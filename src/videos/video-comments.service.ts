import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { isUUID } from 'class-validator';
import { RedisService } from '../common/redis/redis.service';
import {
  captionProblem,
  sanitizeText,
} from '../common/utils/content-filter.util';
import { viewerAvatar } from '../lives/live-avatar';
import { PrismaService } from '../prisma/prisma.service';
import { resolveDisplayName } from '../users/display-name.util';
import { personFollows, personFollowSelect } from '../users/user-follow.util';
import {
  ready,
  sellerVideo,
  unblockedUser,
  videoAuthorSelect,
  visibleSeller,
  visibleUser,
  visibleVideos,
} from './video-visibility';
import { VideosService } from './videos.service';

export type VideoViewer = { userId: string; roles?: Role[] };

const pageSize = 20;
const ownerSelect = { authorId: true, seller: { select: { userId: true } } };
const authorSelect = (seller: Prisma.SellerProfileWhereInput, viewerId?: string) =>
  ({
    ...videoAuthorSelect,
    followsReceived: personFollowSelect(viewerId),
    sellerProfile: {
      where: seller,
      select: {
        id: true,
        storeName: true,
        logoUrl: true,
        followersCount: true,
        followers: viewerId
          ? { where: { userId: viewerId }, select: { userId: true } }
          : false,
      },
    },
  }) satisfies Prisma.UserSelect;

type Author = Prisma.UserGetPayload<{
  select: ReturnType<typeof authorSelect>;
}>;
type Comment = Prisma.StoreVideoCommentGetPayload<{
  include: { user: { select: ReturnType<typeof authorSelect> } };
}>;

function authorDto(user: Author) {
  const seller = user.sellerProfile;
  return {
    userId: user.id,
    name: seller ? seller.storeName : resolveDisplayName(user),
    avatarUrl: seller ? seller.logoUrl : viewerAvatar(user),
    sellerId: seller?.id ?? null,
    isFollowing: !!(seller ? seller.followers?.length : user.followsReceived?.length),
  };
}

function canDelete(
  authorId: string,
  ownerId: string | null,
  viewer?: VideoViewer,
) {
  return (
    !!viewer &&
    (viewer.userId === authorId ||
      viewer.userId === ownerId ||
      viewer.roles?.includes(Role.ADMIN) === true)
  );
}

function commentDto(
  comment: Comment,
  owner: { id: string | null; official: boolean },
  viewer?: VideoViewer,
) {
  return {
    id: comment.id,
    text: comment.text,
    createdAt: comment.createdAt,
    author: authorDto(comment.user),
    isMine: comment.userId === viewer?.userId,
    isCreator: !owner.official && comment.userId === owner.id,
    canDelete: canDelete(comment.userId, owner.id, viewer),
  };
}

function decodeCursor(cursor: string) {
  const [iso, id, extra] = Buffer.from(cursor, 'base64url').toString().split('|');
  const createdAt = new Date(iso);
  if (!isUUID(id) || extra !== undefined || !Number.isFinite(+createdAt) ||
      Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url') !== cursor)
    throw new BadRequestException('Cursor inválido');
  return { createdAt, id };
}

const published = () => ({ ...ready(), publishedAt: { not: null } });
const buyerVideos = (authorId: string, userId?: string) =>
  ({
    ...published(),
    authorType: 'BUYER',
    authorId,
    author: visibleUser(userId),
  }) satisfies Prisma.StoreVideoWhereInput;

@Injectable()
export class VideoCommentsService {
  constructor(
    private db: PrismaService,
    private redis: RedisService,
    private videos: VideosService,
  ) {}

  private async videoOwner(
    videoId: string,
    seller: Prisma.SellerProfileWhereInput,
    userId?: string,
  ) {
    const video = await this.db.storeVideo.findFirst({
      where: {
        id: videoId,
        ...ready(),
        ...visibleVideos(seller, userId),
        // Los videos oficiales son públicos, pero el hilo respeta el bloqueo de su dueño.
        ...(userId
          ? {
              AND: [
                {
                  OR: [
                    { authorType: { not: 'ADMIN' } },
                    { authorId: null },
                    { author: unblockedUser(userId) },
                  ],
                },
              ],
            }
          : {}),
      },
      select: { ...ownerSelect, authorType: true },
    });
    if (!video) throw new NotFoundException('Video no disponible');
    return { id: video.seller?.userId ?? video.authorId, official: video.authorType === 'ADMIN' };
  }

  async list(videoId: string, cursor?: string, viewer?: VideoViewer) {
    const anchor = cursor !== undefined ? decodeCursor(cursor) : undefined;
    const seller = await visibleSeller(this.db, viewer?.userId);
    const owner = await this.videoOwner(videoId, seller, viewer?.userId);
    const rows = await this.db.storeVideoComment.findMany({
      where: {
        videoId,
        user: visibleUser(viewer?.userId),
        ...(anchor
          ? {
              OR: [
                { createdAt: { lt: anchor.createdAt } },
                { createdAt: anchor.createdAt, id: { lt: anchor.id } },
              ],
            }
          : {}),
      },
      include: { user: { select: authorSelect(seller, viewer?.userId) } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: pageSize + 1,
    });
    const items = rows
      .slice(0, pageSize)
      .map((row) => commentDto(row, owner, viewer));
    const last = items.at(-1);
    return {
      items,
      nextCursor: rows.length > pageSize && last
        ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`).toString('base64url')
        : null,
    };
  }

  async create(videoId: string, rawText: string, viewer: VideoViewer) {
    const text = sanitizeText(rawText);
    if (!text || [...text].length > 200)
      throw new BadRequestException(
        'El comentario debe tener entre 1 y 200 caracteres.',
      );
    const problem = captionProblem(text);
    if (problem) {
      const messages = {
        PHONE: 'Quita el número de celular del comentario.',
        LINK: 'Quita el enlace del comentario.',
        WORD: 'Quita las malas palabras del comentario.',
      };
      throw new BadRequestException(messages[problem]);
    }
    const { userId } = viewer;
    const seller = await visibleSeller(this.db, userId);
    const owner = await this.videoOwner(videoId, seller, userId);
    const count = await this.redis.incrementAndGetCounter(
      `video:comment:${userId}`,
      60,
    );
    if (count === null)
      throw new ServiceUnavailableException(
        'No se pudo publicar el comentario. Inténtalo de nuevo.',
      );
    if (count > 10)
      throw new HttpException(
        'Puedes publicar hasta 10 comentarios por minuto.',
        HttpStatus.TOO_MANY_REQUESTS,
      );

    const row = await this.db.$transaction(async (tx) => {
      // Coordina la publicación con la baja de la cuenta, que actualiza esta fila primero.
      const [user] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE id = ${userId} AND "deletedAt" IS NULL AND status = 'ACTIVE' FOR SHARE`;
      if (!user)
        throw new ForbiddenException(
          'Tu cuenta no está habilitada para comentar',
        );
      return tx.storeVideoComment.create({
        data: { videoId, userId, text },
        include: { user: { select: authorSelect(seller, userId) } },
      });
    });
    return commentDto(row, owner, viewer);
  }

  async remove(videoId: string, commentId: string, viewer: VideoViewer) {
    const where = { id: commentId, videoId };
    const comment = await this.db.storeVideoComment.findUnique({
      where,
      select: { userId: true, video: { select: ownerSelect } },
    });
    if (!comment) throw new NotFoundException('Comentario no encontrado');
    const ownerId = comment.video.seller?.userId ?? comment.video.authorId;
    if (!canDelete(comment.userId, ownerId, viewer))
      throw new ForbiddenException('No puedes borrar este comentario');
    await this.db.storeVideoComment.deleteMany({ where });
    return { deleted: true };
  }

  private async visibleAuthor(authorId: string, userId?: string) {
    const seller = await visibleSeller(this.db, userId);
    const user = await this.db.user.findFirst({
      where: { ...visibleUser(userId), id: authorId },
      select: {
        ...authorSelect(seller, userId),
        _count: { select: { followsReceived: { where: personFollows(userId) } } },
      },
    });
    if (!user) throw new NotFoundException('Autor no disponible');
    return user;
  }

  async profile(authorId: string, userId?: string) {
    const user = await this.visibleAuthor(authorId, userId);
    const profile = authorDto(user);
    const where = profile.sellerId
      ? { ...published(), ...sellerVideo({ id: profile.sellerId }) }
      : buyerVideos(authorId, userId);
    return {
      ...profile,
      followersCount: user.sellerProfile?.followersCount ?? user._count.followsReceived,
      videosCount: await this.db.storeVideo.count({ where }),
    };
  }

  async authorVideos(authorId: string, cursor?: string, userId?: string) {
    if (
      !(await this.db.user.findFirst({
        where: { ...visibleUser(userId), id: authorId },
        select: { id: true },
      }))
    )
      throw new NotFoundException('Autor no disponible');
    return this.videos.videoPage(buyerVideos(authorId, userId), userId, cursor);
  }
}
