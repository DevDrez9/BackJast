import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { isUUID } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import {
  isTextFlagged,
  sanitizeText,
} from '../common/utils/content-filter.util';
import { ChatService, VideoAlreadyHandled } from '../chat/chat.service';
import { ChatGateway } from '../chat/chat.gateway';
import {
  assertStoreActive,
  queryPausedStores,
} from '../plans/store-availability';
import { isSellerIdentityRequired } from '../config/app-settings';
import {
  hour,
  pending,
  readyMedia,
  uploadTicket,
  VideoCleanup,
  VideoEvent,
} from './video-media';

export async function visibleSeller(db: PrismaService, userId?: string) {
  const [paused, kyc] = await Promise.all([
    queryPausedStores(db),
    isSellerIdentityRequired(db),
  ]);
  return {
    deletedAt: null,
    id: { notIn: paused.map((x) => x.id) },
    ...(kyc ? { kycStatus: 'APPROVED' as const } : {}),
    user: {
      deletedAt: null,
      status: 'ACTIVE' as const,
      ...(userId
        ? {
            blocksSent: { none: { blockedId: userId } },
            blocksReceived: { none: { blockerId: userId } },
          }
        : {}),
    },
  };
}
export const ready = () => ({
  deletedAt: null,
  status: 'READY' as const,
  expiresAt: { gt: new Date() },
});
export const videoInclude = {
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
  const { kycStatus, ...seller } = v.seller;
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
    isOwner: userId === seller.userId,
    status,
    ...(privateView ? { failReason: v.failReason } : {}),
    seller: { ...seller, isVerified: kycStatus === 'APPROVED', isFollowing },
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
  async upload(
    userId: string,
    dto: { caption?: string; productId?: string; businessId?: string },
  ) {
    const caption = dto.caption ? sanitizeText(dto.caption) : null;
    if (caption && isTextFlagged(caption))
      throw new BadRequestException('Revisa el texto de tu video');
    const ticket = uploadTicket(userId, 'STORE');
    const { businessId, productId } = dto;
    const needsIdentity = await isSellerIdentityRequired(this.db);
    await this.db.$transaction(async (tx) => {
      const [seller] = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "SellerProfile" WHERE "userId" = ${userId} AND "deletedAt" IS NULL FOR UPDATE`;
      if (!seller) throw new ForbiddenException('Necesitas una tienda');
      const sellerId = seller.id;
      if (
        needsIdentity &&
        !(await tx.sellerProfile.findFirst({
          where: { id: sellerId, kycStatus: 'APPROVED' },
          select: { id: true },
        }))
      )
        throw new ForbiddenException(
          'Verifica tu identidad para publicar videos',
        );
      await assertStoreActive(tx, sellerId);
      const count = await tx.storeVideo.count({
        where: {
          sellerId,
          deletedAt: null,
          OR: [
            {
              status: 'UPLOADING',
              createdAt: { gt: new Date(Date.now() - hour) },
            },
            { status: 'PROCESSING' },
            ready(),
          ],
        },
      });
      if (count >= 10)
        throw new ConflictException({
          code: 'VIDEO_LIMIT',
          message: 'Ya tienes diez videos activos',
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
      await tx.storeVideo.create({
        data: { id: ticket.videoId, sellerId, businessId, productId, caption },
      });
    });
    return ticket;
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
      const media = readyMedia(e);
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
            expiresAt: new Date(+publishedAt + 168 * hour),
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
  ) {
    const privateView = mode === 'mine' || mode === 'admin';
    const where: Prisma.StoreVideoWhereInput = privateView
      ? {
          deletedAt: null,
          ...(mode === 'mine' ? { seller: { userId, deletedAt: null } } : {}),
        }
      : {
          ...ready(),
          seller: await visibleSeller(this.db, userId),
          ...(mode === 'store' ? { sellerId: id } : { id }),
        };
    const limit = mode === 'admin' ? 50 : 10;
    const rows = await this.db.storeVideo.findMany({
      where,
      include: videoInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const [likes, follows] = userId
      ? await Promise.all([
          this.db.storeVideoLike.findMany({
            where: { userId, videoId: { in: rows.map((v) => v.id) } },
          }),
          this.db.storeFollow.findMany({
            where: { userId, sellerId: { in: rows.map((v) => v.sellerId) } },
          }),
        ])
      : [[], []];
    const items = rows.slice(0, limit).map((v) =>
      videoDto(
        v,
        userId,
        likes.some((l) => l.videoId === v.id),
        follows.some((f) => f.sellerId === v.sellerId),
        privateView,
      ),
    );
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  }
  async detail(id: string, userId?: string) {
    const [video] = (await this.list(userId, 'detail', id)).items;
    if (!video) throw new NotFoundException('Video no disponible');
    return video;
  }
  async remove(id: string, userId?: string) {
    const result = await this.db.storeVideo.updateMany({
      where: { id, ...(userId ? { seller: { userId } } : {}) },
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
      where: { id, ...ready(), seller: await visibleSeller(this.db, userId) },
      select: { seller: { select: { userId: true } }, viewCount: true },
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
      (video.seller.userId === userId ||
        (!userId &&
          !(await this.redis.acquire(
            'video:view:' +
              id +
              ':' +
              createHash('sha256').update(visitor).digest('hex'),
            168 * hour,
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
