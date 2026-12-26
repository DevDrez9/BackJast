import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, VideoAuthorType } from '@prisma/client';
import { createHash } from 'node:crypto';
import { isUUID } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import {
  captionProblem,
  sanitizeText,
} from '../common/utils/content-filter.util';
import { ChatService, VideoAlreadyHandled } from '../chat/chat.service';
import { ChatGateway } from '../chat/chat.gateway';
import { assertStoreActive } from '../plans/store-availability';
import { isSellerIdentityRequired } from '../config/app-settings';
import { resolveDisplayName } from '../users/display-name.util';
import { followedPeople } from '../users/user-follow.util';
import { viewerAvatar } from '../lives/live-avatar';
import {
  officialVideoName,
  ready,
  videoAuthorSelect,
  visibleSeller,
  visibleVideos,
} from './video-visibility';
import {
  hour,
  pending,
  readyMedia,
  uploadTicket,
  VideoCleanup,
  videoDays,
  VideoEvent,
  videoLifetime,
  videoLimits,
} from './video-media';

const active = () =>
  ({
    deletedAt: null,
    OR: [
      { status: 'UPLOADING', createdAt: { gt: new Date(Date.now() - hour) } },
      { status: 'PROCESSING' },
      ready(),
    ],
  }) satisfies Prisma.StoreVideoWhereInput;

function uploadScope(
  authorType: VideoAuthorType,
  userId: string,
  sellerId?: string,
) {
  return {
    authorType,
    ...(authorType === 'SELLER' ? { sellerId } : {}),
    ...(authorType === 'BUYER' ? { authorId: userId } : {}),
  };
}

function ownedVideos(userId: string, activeStore = false) {
  return {
    OR: [
      {
        authorType: 'SELLER',
        seller: { userId, ...(activeStore ? { deletedAt: null } : {}) },
      },
      { authorType: 'BUYER', authorId: userId },
    ],
  } satisfies Prisma.StoreVideoWhereInput;
}

export const videoInclude = {
  _count: { select: { comments: true } },
  author: { select: videoAuthorSelect },
  seller: {
    select: {
      id: true,
      userId: true,
      storeName: true,
      logoUrl: true,
      kycStatus: true,
    },
  },
  business: {
    select: {
      id: true,
      name: true,
      color: true,
      icon: true,
      logoUrl: true,
      deletedAt: true,
    },
  },
  product: {
    select: {
      id: true,
      title: true,
      price: true,
      imageUrls: true,
      status: true,
      deletedAt: true,
    },
  },
} satisfies Prisma.StoreVideoInclude;
type Row = Prisma.StoreVideoGetPayload<{ include: typeof videoInclude }>;
export function videoDto(
  v: Row,
  userId?: string,
  liked = false,
  isFollowing = false,
  privateView = false,
) {
  const {
    id,
    caption,
    videoUrl,
    posterUrl,
    width,
    height,
    durationMs,
    publishedAt,
    expiresAt,
    viewCount,
    likesCount,
    sharesCount,
    status,
    product: p,
    business: b,
  } = v;
  const { kycStatus, ...seller } = v.seller ?? {};
  const author = v.seller
    ? {
        userId: v.seller.userId,
        name: v.seller.storeName,
        avatarUrl: v.seller.logoUrl,
      }
    : v.authorType === 'ADMIN'
      ? { userId: null, name: officialVideoName, avatarUrl: null }
      : {
          userId: v.authorId,
          name: resolveDisplayName(v.author),
          avatarUrl: viewerAvatar(v.author),
        };
  return {
    id,
    caption,
    videoUrl,
    posterUrl,
    width,
    height,
    durationMs,
    publishedAt,
    expiresAt,
    viewCount,
    likesCount,
    sharesCount,
    liked,
    commentsCount: v._count.comments,
    isOwner: !!userId && userId === (v.seller?.userId ?? v.authorId),
    authorType: v.authorType,
    author: { ...author, isFollowing: v.authorType !== 'ADMIN' && isFollowing },
    status,
    ...(privateView ? { failReason: v.failReason } : {}),
    seller: v.seller
      ? { ...seller, isVerified: kycStatus === 'APPROVED', isFollowing }
      : null,
    business:
      b && !b.deletedAt
        ? {
            id: b.id,
            name: b.name,
            color: b.color,
            icon: b.icon,
            logoUrl: b.logoUrl,
          }
        : null,
    product:
      p && !p.deletedAt && p.status === 'ACTIVE'
        ? {
            id: p.id,
            title: p.title,
            price: Number(p.price),
            imageUrl: p.imageUrls[0] ?? null,
          }
        : null,
  };
}

@Injectable()
export class VideosService {
  constructor(
    private db: PrismaService,
    private redis: RedisService,
    private chat: ChatService,
    private gateway: ChatGateway,
    private hub: RealtimeHub,
    private cleanup: VideoCleanup,
  ) {}
  async limits(userId: string) {
    const seller = await this.db.sellerProfile.findFirst({
      where: { userId, deletedAt: null },
      select: { id: true },
    });
    const authorType = seller ? 'SELLER' : 'BUYER';
    const activeCount = await this.db.storeVideo.count({
      where: { ...uploadScope(authorType, userId, seller?.id), ...active() },
    });
    return {
      authorType,
      ...videoLimits[authorType],
      activeCount,
      days: videoDays,
    };
  }
  async upload(
    userId: string,
    dto: { caption?: string; productId?: string; businessId?: string },
    official = false,
  ) {
    const caption = dto.caption ? sanitizeText(dto.caption) : null;
    const problem = caption && captionProblem(caption);
    if (problem) {
      const messages = {
        PHONE:
          'Quita el número de celular del texto. Te pueden escribir por el chat de Jast.',
        LINK: 'Quita el enlace del texto del video.',
        WORD: 'Quita las malas palabras del texto del video.',
      };
      throw new BadRequestException(messages[problem]);
    }
    const { businessId, productId } = dto;
    const needsIdentity =
      !official && (await isSellerIdentityRequired(this.db));
    return this.db.$transaction(async (tx) => {
      const [seller] = official
        ? []
        : await tx.$queryRaw<
            { id: string; kycStatus: string }[]
          >`SELECT id, "kycStatus" FROM "SellerProfile" WHERE "userId" = ${userId} AND "deletedAt" IS NULL FOR UPDATE`;
      const sellerId = seller?.id;
      const authorType = official ? 'ADMIN' : seller ? 'SELLER' : 'BUYER';
      if (seller) {
        if (needsIdentity && seller.kycStatus !== 'APPROVED')
          throw new ForbiddenException(
            'Verifica tu identidad para publicar videos',
          );
        await assertStoreActive(tx, seller.id);
      } else {
        if (businessId != null || productId != null)
          throw new BadRequestException(
            'Solo las tiendas pueden etiquetar productos o negocios',
          );
        const [user] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "User" WHERE id = ${userId} AND "deletedAt" IS NULL AND status = 'ACTIVE' FOR UPDATE`;
        if (!user)
          throw new ForbiddenException(
            'Tu cuenta no está habilitada para publicar videos',
          );
        // El cupo oficial se comparte entre todas las cuentas ADMIN.
        if (official)
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(172904816, 1)`;
      }
      const max = videoLimits[authorType].maxActive;
      const count = await tx.storeVideo.count({
        where: { ...uploadScope(authorType, userId, sellerId), ...active() },
      });
      if (count >= max)
        throw new ConflictException({
          code: 'VIDEO_LIMIT',
          message: `Ya tienes ${max} videos activos. Borra uno para subir otro.`,
        });
      if (
        businessId != null &&
        !(await tx.storeBusiness.findFirst({
          where: { id: businessId, sellerId, deletedAt: null },
          select: { id: true },
        }))
      )
        throw new BadRequestException('Negocio inválido');
      if (
        productId != null &&
        !(await tx.product.findFirst({
          where: { id: productId, sellerId, deletedAt: null },
          select: { id: true },
        }))
      )
        throw new BadRequestException('Producto inválido');
      const ticket = uploadTicket(userId, 'STORE', authorType);
      await tx.storeVideo.create({
        data: {
          id: ticket.videoId,
          authorType,
          authorId: seller ? null : userId,
          sellerId,
          businessId,
          productId,
          caption,
        },
      });
      return ticket;
    });
  }
  async chatUpload(userId: string, sessionId: string) {
    await this.chat.checkMessageAccess(sessionId, userId);
    const ticket = uploadTicket(userId, 'CHAT');
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      if (
        (await tx.chatVideo.count({
          where: { userId, createdAt: { gt: new Date(Date.now() - hour) } },
        })) >= 20
      )
        throw new HttpException('Puedes enviar hasta 20 videos por hora', 429);
      await tx.chatVideo.create({
        data: { id: ticket.videoId, userId, sessionId },
      });
    });
    return ticket;
  }
  async event(e: VideoEvent) {
    if (
      !e ||
      !isUUID(e.videoId) ||
      !['STORE', 'CHAT'].includes(e.purpose) ||
      !['READY', 'FAILED'].includes(e.status)
    )
      throw new BadRequestException('Evento inválido');
    const id = e.videoId,
      where = { id, ...pending };
    const store = e.purpose === 'STORE';
    const row = store
      ? await this.db.storeVideo.findUnique({ where: { id } })
      : await this.db.chatVideo.findUnique({ where: { id } });
    if (!row || row.deletedAt) {
      if (
        !row &&
        (store
          ? await this.db.chatVideo.findUnique({ where: { id } })
          : await this.db.storeVideo.findUnique({ where: { id } }))
      )
        throw new BadRequestException('Tipo de video inválido');
      await this.cleanup.remove(id);
      return { ok: true };
    }
    if (row.status === 'READY' || row.status === 'FAILED') return { ok: true };
    if (e.status === 'FAILED') {
      const reason = e.reason ?? 'PROCESSING_ERROR';
      if (
        !['TOO_LONG', 'TOO_BIG', 'INVALID', 'PROCESSING_ERROR'].includes(reason)
      )
        throw new BadRequestException('Motivo inválido');
      const data = { status: 'FAILED' as const, failReason: reason };
      if ('sessionId' in row) {
        if ((await this.db.chatVideo.updateMany({ where, data })).count)
          this.hub.emitToUser(row.userId, 'chatVideoFailed', {
            sessionId: row.sessionId,
            videoId: id,
            reason,
          });
      } else await this.db.storeVideo.updateMany({ where, data });
    } else {
      const media = readyMedia(
        e,
        'authorType' in row ? row.authorType : undefined,
      );
      if ('sessionId' in row) {
        const { videoUrl: url, posterUrl, width, height, durationMs } = media;
        try {
          const result = await this.chat.saveVideo(row.sessionId, row.userId, {
            type: 'video',
            videoId: id,
            url,
            posterUrl,
            width,
            height,
            durationMs,
          });
          await this.gateway.publishMessage(row.sessionId, result);
        } catch (err) {
          if (err instanceof VideoAlreadyHandled) return { ok: true };
          if (!(err instanceof HttpException) || err.getStatus() >= 500)
            throw err;
          if (
            (
              await this.db.chatVideo.updateMany({
                where,
                data: { deletedAt: new Date() },
              })
            ).count
          )
            await this.cleanup.remove(id);
        }
      } else {
        const publishedAt = new Date();
        await this.db.storeVideo.updateMany({
          where,
          data: {
            ...media,
            status: 'READY',
            publishedAt,
            expiresAt: new Date(+publishedAt + videoLifetime),
          },
        });
      }
    }
    return { ok: true };
  }
  async list(
    userId?: string,
    mode: 'mine' | 'admin' | 'store' | 'detail' = 'detail',
    id?: string,
    cursor?: string,
    author?: VideoAuthorType,
  ) {
    const privateView = mode === 'mine' || mode === 'admin';
    const where: Prisma.StoreVideoWhereInput = privateView
      ? {
          deletedAt: null,
          ...(mode === 'mine'
            ? ownedVideos(userId!, true)
            : { authorType: author }),
        }
      : {
          ...ready(),
          ...visibleVideos(
            await visibleSeller(this.db, userId),
            userId,
            mode === 'detail',
          ),
          ...(mode === 'store' ? { sellerId: id } : { id }),
        };
    return this.videoPage(
      where,
      userId,
      cursor,
      mode === 'admin' ? 50 : 10,
      privateView,
    );
  }
  async videoPage(
    where: Prisma.StoreVideoWhereInput,
    userId?: string,
    cursor?: string,
    limit = 10,
    privateView = false,
  ) {
    const rows = await this.db.storeVideo.findMany({
      where,
      include: videoInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const [likes, follows, people] = userId
      ? await Promise.all([
          this.db.storeVideoLike.findMany({
            where: { userId, videoId: { in: rows.map((v) => v.id) } },
          }),
          this.db.storeFollow.findMany({
            where: {
              userId,
              sellerId: {
                in: rows.flatMap((v) => (v.sellerId ? [v.sellerId] : [])),
              },
            },
          }),
          followedPeople(
            this.db,
            userId,
            rows.flatMap((v) => v.authorType === 'BUYER' && v.authorId ? [v.authorId] : []),
          ),
        ])
      : [[], [], new Set<string>()];
    const items = rows.slice(0, limit).map((v) =>
      videoDto(
        v,
        userId,
        likes.some((l) => l.videoId === v.id),
        v.authorType === 'BUYER'
          ? !!v.authorId && people.has(v.authorId)
          : follows.some((f) => f.sellerId === v.sellerId),
        privateView,
      ),
    );
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  }
  async detail(id: string, userId?: string, allAuthors = false) {
    const [video] = (await this.list(userId, 'detail', id)).items;
    if (!video) throw new NotFoundException('Video no disponible');
    if (!allAuthors && video.authorType !== 'SELLER')
      throw new NotFoundException('Actualiza Jast para ver este video');
    return video;
  }
  async remove(id: string, userId?: string) {
    const result = await this.db.storeVideo.updateMany({
      where: { id, ...(userId ? ownedVideos(userId) : {}) },
      data: { deletedAt: new Date() },
    });
    if (!result.count) throw new NotFoundException('Video no encontrado');
    await this.cleanup.remove(id);
    return { deleted: true };
  }
  async interact(
    id: string,
    userId: string | undefined,
    action: 'view' | 'share' | 'like' | 'unlike',
    watchedMs = 0,
    visitor = '',
  ) {
    const video = await this.db.storeVideo.findFirst({
      where: {
        id,
        ...ready(),
        ...visibleVideos(await visibleSeller(this.db, userId), userId),
      },
      select: {
        seller: { select: { userId: true } },
        authorId: true,
        viewCount: true,
      },
    });
    if (!video) throw new NotFoundException('Video no disponible');
    const where = { id };
    if (action === 'share')
      return this.db.storeVideo.update({
        where,
        data: { sharesCount: { increment: 1 } },
        select: { sharesCount: true },
      });
    if (
      action === 'view' &&
      ((userId && userId === (video.seller?.userId ?? video.authorId)) ||
        (!userId &&
          !(await this.redis.acquire(
            'video:view:' +
              id +
              ':' +
              createHash('sha256').update(visitor).digest('hex'),
            videoLifetime,
          ))))
    )
      return { viewCount: video.viewCount };
    return this.db.$transaction(async (tx) => {
      const data = { videoId: id, userId: userId! };
      if (action === 'view') {
        const first =
          !userId ||
          (
            await tx.storeVideoView.createMany({
              data: { ...data, watchedMs },
              skipDuplicates: true,
            })
          ).count;
        if (!first)
          await tx.storeVideoView.updateMany({
            where: { ...data, watchedMs: { lt: watchedMs } },
            data: { watchedMs },
          });
        return tx.storeVideo.update({
          where,
          data: { viewCount: { increment: first ? 1 : 0 } },
          select: { viewCount: true },
        });
      }
      const liked = action === 'like';
      const { count } = liked
        ? await tx.storeVideoLike.createMany({ data, skipDuplicates: true })
        : await tx.storeVideoLike.deleteMany({ where: data });
      return {
        liked,
        ...(await tx.storeVideo.update({
          where,
          data: { likesCount: { increment: liked ? count : -count } },
          select: { likesCount: true },
        })),
      };
    });
  }
}
