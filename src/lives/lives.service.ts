import type { ParticipantDto } from './dto/participant.dto';
import { avatarSelect, viewerAvatar } from './live-avatar';
import { assertStoreVisible, assertPublicStoreVisible, sellingStoresWhere } from '../plans/store-availability';
import { assertProductPrices } from '../products/max-price.util';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, UnauthorizedException, ServiceUnavailableException } from '@nestjs/common';
import { LiveStatus, Prisma, ProductStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { resolveDisplayName } from '../users/display-name.util';
import { personFollows, personFollowSelect } from '../users/user-follow.util';
import { LivesClientService } from './lives-client.service';
import { randomUUID } from 'node:crypto';
import { LiveProgrammingService, LIVE_TIMEZONE } from './live-programming.service';
import {
  assertLiveEligibility,
  liveFollowerRequirement,
} from './live-eligibility';
import { SearchHistoryService } from '../search/search-history.service';
import { interestTerms, rankLives, RECO_REASONS } from './live-recommendations.util';
import { parseTopLikers } from './top-likers.util';
import {
  CreateLiveDto,
  EndLiveDto,
  ListLivesQueryDto,
  LiveServiceEventDto,
  ModerateLiveDto,
  PinLiveProductDto,
  RecommendedLivesQueryDto,
  RecommendationEventDto,
  SetLiveCatalogDto,
  UpdateLiveDto,
} from './dto/lives.dto';

export const MSG_LIVE_NOT_FOUND = 'Live no encontrado';
export const MSG_NOT_YOUR_LIVE = 'Este live no es de tu tienda';
export const MSG_ALREADY_LIVE = 'Ya tienes un live en curso. Termínalo antes de empezar otro.';
export const MSG_LIVE_NOT_ON_AIR = 'El live no está en vivo';
export const MSG_LIVE_CLOSED = 'El live ya terminó';
export const MSG_LIVE_PRODUCT_NOT_OWNED = 'Solo puedes agregar productos activos de tu tienda';
export const MSG_LIVE_PRICE_HIGHER = 'El precio del live debe ser menor al precio normal del producto';
export const MSG_PRODUCT_NOT_IN_CATALOG = 'El producto no está en el catálogo del live';
export const MAX_SCHEDULED_LIVES = 20;

/** Puntuación de popularidad: viewerCount * 10 + likesCount. */
export const LIVE_FEED_SCORE = { viewerCount: 10, likesCount: 1 } as const;
const LIVE_FEED_CANDIDATE_LIMIT = 500;

const SELLER_SELECT = { id: true, storeName: true, logoUrl: true, bannerUrl: true, followersCount: true, userId: true, department: true, city: true } as const;
const PUBLIC_SELLER = { deletedAt: null, user: { status: 'ACTIVE' as const } };

export const LIVE_LIST_INCLUDE = {
  seller: { select: SELLER_SELECT },
  category: { select: { id: true, name: true } },
  _count: { select: { products: { where: { isActive: true } } } },
} satisfies Prisma.LiveInclude;

const CATALOG_INCLUDE = {
  product: {
    select: {
      id: true,
      title: true,
      audience: true,
      price: true,
      imageUrls: true,
      stockAvailable: true,
      stockReserved: true,
      status: true,
      deletedAt: true,
      measurements: true,
      sellerId: true,
    },
  },
} satisfies Prisma.LiveProductInclude;

type LiveListRow = Prisma.LiveGetPayload<{ include: typeof LIVE_LIST_INCLUDE }>;
type CatalogRow = Prisma.LiveProductGetPayload<{ include: typeof CATALOG_INCLUDE }>;

/**
 * Lives de las tiendas (19-11-2026). El back es la fuente de verdad del live
 * (quién, cuándo, catálogo, precios, stock, dinero). El microservicio de lives
 * (docs/lives-microservicio.md) maneja el video, el chat, los likes y los
 * espectadores, y avisa al back con eventos firmados (POST /internal/lives/events).
 *
 * Programar o iniciar requiere el mínimo de seguidores. La compra dentro
 * del live usa el checkout normal (POST /orders con liveId): mismo stock,
 * misma retención del pago, misma logística; si la tienda no puede vender
 * (sin suscripción), el live se ve pero la compra se bloquea con el mensaje de siempre.
 */
@Injectable()
export class LivesService {
  private readonly logger = new Logger(LivesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: LivesClientService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly realtime?: RealtimeHub,
    @Optional() private readonly programming?: LiveProgrammingService,
    @Optional() private readonly searchHistory?: SearchHistoryService,
  ) {}

  // ------------------------------------------------------------------ helpers

  private async sellerOf(userId: string) {
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, storeName: true, logoUrl: true, liveBlockedWords: true, deletedAt: true, followersCount: true },
    });
    if (!seller || seller.deletedAt) throw new ForbiddenException('Necesitas una tienda para hacer lives');
    return seller;
  }

  private async ownLive(userId: string, liveId: string) {
    const seller = await this.sellerOf(userId);
    const live = await this.prisma.live.findUnique({ where: { id: liveId } });
    if (!live) throw new NotFoundException(MSG_LIVE_NOT_FOUND);
    if (live.sellerId !== seller.id) throw new ForbiddenException(MSG_NOT_YOUR_LIVE);
    return { seller, live };
  }

  listView(l: LiveListRow, flags?: { following: Set<string>; reminded: Set<string> }) {
    return {
      id: l.id,
      title: l.title,
      description: l.description,
      coverUrl: l.coverUrl,
      status: l.status,
      tags: l.tags,
      category: l.category,
      scheduledAt: l.scheduledAt,
      startedAt: l.startedAt,
      endedAt: l.endedAt,
      viewerCount: l.viewerCount,
      likesCount: l.likesCount,
      productsCount: l._count.products,
      replayUrl: l.replayUrl,
      scheduleId: l.scheduleId,
      ...(flags ? { isFollowing: flags.following.has(l.sellerId), isReminded: flags.reminded.has(l.id) } : {}),
      store: {
        id: l.seller.id,
        storeName: l.seller.storeName,
        logoUrl: l.seller.logoUrl,
        bannerUrl: l.seller.bannerUrl,
        followersCount: l.seller.followersCount,
        city: l.seller.city,
      },
    };
  }

  private async flags(rows: LiveListRow[], userId?: string | null) {
    if (!userId) return undefined;
    const [following, reminders] = await Promise.all([
      this.prisma.storeFollow.findMany({
        where: { userId, sellerId: { in: [...new Set(rows.map((row) => row.sellerId))] } },
        select: { sellerId: true },
      }),
      this.prisma.liveReminder.findMany({
        where: { userId, liveId: { in: rows.map((row) => row.id) } },
        select: { liveId: true },
      }),
    ]);
    return {
      following: new Set(following.map(({ sellerId }) => sellerId)),
      reminded: new Set(reminders.map(({ liveId }) => liveId)),
    };
  }

  /** Precio que se cobra ahora: el del live solo mientras está EN VIVO. */
  private catalogView(rows: CatalogRow[], status: LiveStatus) {
    return rows
      .filter((r) => r.isActive && !r.product.deletedAt)
      .sort((a, b) => Number(!!b.pinnedAt) - Number(!!a.pinnedAt) || a.sortOrder - b.sortOrder)
      .map((r) => {
        const livePrice = r.livePrice == null ? null : new Prisma.Decimal(r.livePrice);
        const applies = status === LiveStatus.LIVE && livePrice != null && livePrice.lt(r.product.price);
        return {
          productId: r.product.id,
          title: r.product.title,
          audience: r.product.audience,
          imageUrl: r.product.imageUrls?.[0] ?? null,
          price: r.product.price,
          livePrice,
          // Precio con el que sale el checkout si compras ahora desde el live (una oferta más baja también aplica)
          currentPrice: applies ? livePrice : r.product.price,
          stockAvailable: r.product.stockAvailable,
          stockReserved: r.product.stockReserved,
          isReserved: r.product.stockAvailable === 0 && r.product.stockReserved > 0,
          purchasable: r.product.status === ProductStatus.ACTIVE && r.product.stockAvailable > 0,
          sizes: Object.keys(((r.product.measurements as any)?.sizes ?? {}) as Record<string, unknown>),
          pinned: !!r.pinnedAt,
          sortOrder: r.sortOrder,
        };
      });
  }

  private async assertProducts(sellerId: string, productIds: string[]) {
    if (!productIds.length) return [];
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds }, sellerId, deletedAt: null, status: ProductStatus.ACTIVE },
      select: { id: true, price: true },
    });
    if (products.length !== new Set(productIds).size) throw new BadRequestException(MSG_LIVE_PRODUCT_NOT_OWNED);
    return products;
  }

  // ------------------------------------------------------------------ tienda

  async create(userId: string, dto: CreateLiveDto) {
    const seller = await this.sellerOf(userId);
    await assertLiveEligibility(this.prisma, seller.id, seller.followersCount);
    // Solo cuentan los que tienen fecha: preparar un live «para ahora» y no
    // iniciarlo no debe impedir transmitir (esos los limpia cancelAbandoned).
    const open = await this.prisma.live.count({
      where: { sellerId: seller.id, status: LiveStatus.SCHEDULED, scheduledAt: { not: null } },
    });
    if (dto.scheduledAt && open >= MAX_SCHEDULED_LIVES)
      throw new BadRequestException(`Tienes ${open} lives programados. Cancela alguno antes de crear otro.`);
    if (dto.scheduledAt && new Date(dto.scheduledAt).getTime() < Date.now() - 5 * 60_000)
      throw new BadRequestException('La fecha programada ya pasó');
    const productIds = [...new Set(dto.productIds ?? [])];
    await this.assertProducts(seller.id, productIds);
    const live = await this.prisma.live.create({
      data: {
        sellerId: seller.id,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        coverUrl: dto.coverUrl || null,
        categoryId: dto.categoryId ?? null,
        tags: [...new Set((dto.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))],
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        products: { create: productIds.map((productId, i) => ({ productId, sortOrder: i })) },
      },
    });
    return this.detail(live.id, userId);
  }

  async update(userId: string, liveId: string, dto: UpdateLiveDto) {
    const { seller, live } = await this.ownLive(userId, liveId);
    if (live.status === LiveStatus.ENDED || live.status === LiveStatus.CANCELLED)
      throw new BadRequestException(MSG_LIVE_CLOSED);
    const data = {
      ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
      ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
      ...(dto.coverUrl !== undefined ? { coverUrl: dto.coverUrl || null } : {}),
      ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
      ...(dto.tags !== undefined ? { tags: [...new Set(dto.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))] } : {}),
    };
    if (live.status === LiveStatus.SCHEDULED && dto.scheduledAt !== undefined) {
      if (dto.scheduledAt) await assertLiveEligibility(this.prisma, seller.id, seller.followersCount);
      const scheduledAt = dto.scheduledAt ? new Date(dto.scheduledAt) : null;
      const changed = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Live" WHERE "id" = ${liveId} FOR UPDATE`;
        const current = await tx.live.findUnique({ where: { id: liveId }, select: { status: true, scheduledAt: true } });
        if (current?.status !== LiveStatus.SCHEDULED) throw new BadRequestException('El live debe estar programado');
        const changed = scheduledAt?.getTime() !== current.scheduledAt?.getTime();
        await tx.live.update({ where: { id: liveId }, data: { ...data, scheduledAt } });
        if (changed)
          await tx.liveReminder.updateMany({ where: { liveId, notifiedAt: { not: null } }, data: { notifiedAt: null } });
        return changed;
      });
      if (changed) await this.programming?.queueReminder(liveId, scheduledAt, true);
    } else {
      await this.prisma.live.update({ where: { id: liveId }, data });
    }
    return this.detail(liveId, userId);
  }

  /** Reemplaza el catálogo del live. Mientras está EN VIVO los espectadores lo ven al instante. */
  async setCatalog(userId: string, liveId: string, dto: SetLiveCatalogDto) {
    const { seller, live } = await this.ownLive(userId, liveId);
    if (live.status === LiveStatus.ENDED || live.status === LiveStatus.CANCELLED)
      throw new BadRequestException(MSG_LIVE_CLOSED);
    const ids = dto.items.map((i) => i.productId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Hay productos repetidos en el catálogo');
    const products = await this.assertProducts(seller.id, ids);
    await assertProductPrices(
      this.prisma,
      dto.items.map((item) => item.livePrice),
    );
    const priceOf = new Map(products.map((p) => [p.id, new Prisma.Decimal(p.price)]));
    for (const i of dto.items) {
      if (i.livePrice != null && !new Prisma.Decimal(i.livePrice).lt(priceOf.get(i.productId)!))
        throw new BadRequestException(MSG_LIVE_PRICE_HIGHER);
    }
    await this.prisma.$transaction([
      this.prisma.liveProduct.updateMany({
        where: { liveId, productId: { notIn: ids } },
        data: { isActive: false, pinnedAt: null },
      }),
      ...dto.items.map((i, idx) =>
        this.prisma.liveProduct.upsert({
          where: { liveId_productId: { liveId, productId: i.productId } },
          update: { isActive: true, livePrice: i.livePrice ?? null, sortOrder: i.sortOrder ?? idx },
          create: { liveId, productId: i.productId, livePrice: i.livePrice ?? null, sortOrder: i.sortOrder ?? idx },
        }),
      ),
    ]);
    const view = await this.detail(liveId, userId);
    if (live.status === LiveStatus.LIVE)
      await this.client.pushEvent(live.roomId, 'catalog.updated', { liveId, products: view.products });
    return view;
  }

  /** Fija en pantalla un producto del catálogo (o lo quita con productId null). */
  async pin(userId: string, liveId: string, dto: PinLiveProductDto) {
    const { live } = await this.ownLive(userId, liveId);
    if (live.status !== LiveStatus.LIVE) throw new BadRequestException(MSG_LIVE_NOT_ON_AIR);
    if (dto.productId) {
      const lp = await this.prisma.liveProduct.findFirst({ where: { liveId, productId: dto.productId, isActive: true } });
      if (!lp) throw new BadRequestException(MSG_PRODUCT_NOT_IN_CATALOG);
    }
    await this.prisma.$transaction([
      this.prisma.liveProduct.updateMany({ where: { liveId, pinnedAt: { not: null } }, data: { pinnedAt: null } }),
      ...(dto.productId
        ? [
            this.prisma.liveProduct.updateMany({
              where: { liveId, productId: dto.productId },
              data: { pinnedAt: new Date() },
            }),
          ]
        : []),
    ]);
    const view = await this.detail(liveId, userId);
    const pinned = view.products.find((p) => p.pinned) ?? null;
    await this.client.pushEvent(live.roomId, pinned ? 'product.pinned' : 'product.unpinned', { liveId, product: pinned });
    return view;
  }

  /**
   * Empezar el live: crea la sala en el microservicio y devuelve a la tienda
   * dónde transmitir (ingesta) y su token de PUBLISHER. Repetirlo con el live
   * ya EN VIVO devuelve un token nuevo (reconexión de la app).
   */
  async start(userId: string, liveId: string) {
    const { seller, live } = await this.ownLive(userId, liveId);
    if (live.status === LiveStatus.ENDED || live.status === LiveStatus.CANCELLED)
      throw new BadRequestException(MSG_LIVE_CLOSED);
    await assertLiveEligibility(this.prisma, seller.id, seller.followersCount);
    this.client.assertConfigured();
    if (live.status === LiveStatus.SCHEDULED) {
      const other = await this.prisma.live.findFirst({
        where: { sellerId: seller.id, status: LiveStatus.LIVE, id: { not: liveId } },
        select: { id: true },
      });
      if (other) throw new ConflictException(MSG_ALREADY_LIVE);
    }
    const room = await this.client.createRoom({
      blockedWords: seller.liveBlockedWords,
      id: live.id,
      sellerId: seller.id,
      title: live.title,
    });
    if (live.status === LiveStatus.SCHEDULED) {
      const transition = async (db: Prisma.TransactionClient) => {
        if (live.scheduleId) await db.$queryRaw`SELECT "id" FROM "LiveSchedule" WHERE "id" = ${live.scheduleId} FOR UPDATE`;
        const claim = await db.live.updateMany({
          where: { id: liveId, status: LiveStatus.SCHEDULED },
          data: {
            status: LiveStatus.LIVE,
            startedAt: new Date(),
            roomId: room.roomId,
            playbackUrl: room.playbackUrl ?? null,
          },
        });
        if (claim.count && live.scheduleId)
          await db.liveSchedule.updateMany({ where: { id: live.scheduleId }, data: { missedCount: 0 } });
        return claim;
      };
      const claim = live.scheduleId ? await this.prisma.$transaction(transition) : await transition(this.prisma);
      if (!claim.count) {
        const fresh = await this.prisma.live.findUnique({ where: { id: liveId }, select: { status: true } });
        if (fresh?.status !== LiveStatus.LIVE) throw new BadRequestException(MSG_LIVE_CLOSED);
      }
      this.realtime?.emitToStore(seller.id, 'live.started', { liveId });
    } else if (!live.roomId || live.roomId !== room.roomId) {
      await this.prisma.live.update({
        where: { id: liveId },
        data: { roomId: room.roomId, playbackUrl: room.playbackUrl ?? live.playbackUrl },
      });
    }
    await this.programming?.enqueueFollowers(liveId);
    const token = this.client.token({
      sub: userId,
      liveId,
      roomId: room.roomId,
      role: 'PUBLISHER',
      name: seller.storeName,
      avatarUrl: seller.logoUrl || null,
      canInteract: true,
      sellerId: seller.id,
    });
    return {
      live: await this.detail(liveId, userId),
      publish: {
        ingestUrl: room.ingestUrl,
        streamKey: room.streamKey,
        wsUrl: this.client.publicWsUrl,
        token: token.token,
        tokenExpiresAt: token.expiresAt,
      },
    };
  }

  async cancel(userId: string, id: string, dto: EndLiveDto) {
    const { live } = await this.ownLive(userId, id);
    if (live.status !== LiveStatus.SCHEDULED && live.status !== LiveStatus.CANCELLED) {
      throw new BadRequestException('El live debe estar programado');
    }
    if (live.status === LiveStatus.SCHEDULED) {
      const claim = await this.prisma.live.updateMany({
        where: { id, status: LiveStatus.SCHEDULED },
        data: { status: LiveStatus.CANCELLED, endedAt: new Date(), endedReason: dto.reason ?? 'Cancelado por la tienda' },
      });
      if (claim.count) await this.programming?.notifyReminders(id, 'Live cancelado');
    }
    return this.detail(id, userId);
  }

  /** Terminar el live (la tienda, o el admin con actor ADMIN). */
  async end(userId: string, liveId: string, dto: EndLiveDto, actor: 'SELLER' | 'ADMIN' = 'SELLER') {
    const live =
      actor === 'ADMIN'
        ? await this.prisma.live.findUnique({ where: { id: liveId } })
        : (await this.ownLive(userId, liveId)).live;
    if (!live) throw new NotFoundException(MSG_LIVE_NOT_FOUND);
    if (live.status === LiveStatus.SCHEDULED) {
      const claim = await this.prisma.live.updateMany({
        where: { id: liveId, status: LiveStatus.SCHEDULED },
        data: {
          status: LiveStatus.CANCELLED,
          endedAt: new Date(),
          endedReason: dto.reason ?? (actor === 'ADMIN' ? 'Cancelado por el administrador' : 'Cancelado por la tienda'),
        },
      });
      if (claim.count) await this.programming?.notifyReminders(liveId, 'Live cancelado');
      return this.detail(liveId, actor === 'ADMIN' ? null : userId);
    }
    if (live.status !== LiveStatus.LIVE) return this.detail(liveId, actor === 'ADMIN' ? null : userId);
    await this.closeLive(
      liveId,
      dto.reason ?? (actor === 'ADMIN' ? 'Terminado por el administrador' : 'Terminado por la tienda'),
    );
    if (live.roomId) {
      await this.client.pushEvent(live.roomId, 'live.ending', { liveId, reason: dto.reason ?? null });
      await this.client.endRoom(live.roomId, actor).catch(() => null);
    }
    return this.detail(liveId, actor === 'ADMIN' ? null : userId);
  }

  private async closeLive(liveId: string, reason: string, stats?: Record<string, unknown>) {
    const claim = await this.prisma.live.updateMany({
      where: { id: liveId, status: LiveStatus.LIVE },
      data: { status: LiveStatus.ENDED, endedAt: new Date(), endedReason: reason.slice(0, 200), viewerCount: 0 },
    });
    if (claim.count) {
      await this.prisma.liveProduct.updateMany({ where: { liveId, pinnedAt: { not: null } }, data: { pinnedAt: null } });
      if (stats) await this.applyStats(liveId, stats, true);
      const live = await this.prisma.live.findUnique({ where: { id: liveId }, select: { sellerId: true } });
      this.realtime?.emitToStore(live?.sellerId, 'live.ended', { liveId });
    }
    return claim.count > 0;
  }

  async moderate(userId: string, liveId: string, dto: ModerateLiveDto) {
    const { live } = await this.ownLive(userId, liveId);
    if (live.status !== LiveStatus.LIVE || !live.roomId) throw new BadRequestException(MSG_LIVE_NOT_ON_AIR);
    await this.client.moderate(live.roomId, dto.userId, dto.action);
    return { ok: true };
  }

  storeSchedules(sellerId: string) {
    return this.programming!.publicSchedules(sellerId);
  }

  async mine(userId: string, query: ListLivesQueryDto) {
    const seller = await this.sellerOf(userId);
    return this.list({ ...query, sellerId: seller.id }, { anyStatus: !query.status, userId, internal: true });
  }

  async eligibility(userId: string) {
    const seller = await this.sellerOf(userId);
    const { followersCount, required, canSell } = await liveFollowerRequirement(
      this.prisma,
      seller.id,
      seller.followersCount,
    );
    return { followersCount, required, canSell };
  }

  async participant(liveId: string, userId: string, viewerId?: string) {
    const live = await this.prisma.live.findFirst({
      where: { id: liveId, status: 'LIVE', seller: { ...PUBLIC_SELLER, ...(await sellingStoresWhere(this.prisma)) } },
      select: { seller: { select: { userId: true } } },
    });
    if (!live) throw new NotFoundException(MSG_LIVE_NOT_FOUND);
    const owner = live.seller.userId === userId;
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null, status: 'ACTIVE', ...(!owner ? { liveViewers: { some: { liveId } } } : {}) },
      select: {
        displayName: true,
        profilePictureUrl: true,
        createdAt: true,
        followsReceived: personFollowSelect(viewerId),
        _count: { select: { storeFollows: true, followsReceived: { where: personFollows(viewerId) } } },
        sellerProfile: {
          select: {
            id: true,
            deletedAt: true,
            storeName: true,
            logoUrl: true,
            city: true,
            followersCount: true,
            kycStatus: true,
            _count: { select: { products: { where: { status: 'ACTIVE', deletedAt: null } } } },
          },
        },
      },
    });
    if (!user) throw new NotFoundException('Participante no encontrado');
    const s = user.sellerProfile;
    let store: ParticipantDto['store'] = null;
    if (
      s &&
      !s.deletedAt &&
      (await this.prisma.sellerProfile.findFirst({
        where: { id: s.id, ...(await sellingStoresWhere(this.prisma)) },
        select: { id: true },
      }))
    ) {
      const stats = await this.prisma.review.aggregate({
        where: { sellerId: s.id, deletedAt: null },
        _avg: { rating: true },
        _count: true,
      });
      store = {
        sellerId: s.id,
        storeName: s.storeName,
        logoUrl: s.logoUrl,
        city: s.city,
        followersCount: s.followersCount,
        productsCount: s._count.products,
        rating: stats._avg.rating ?? 0,
        reviewsCount: stats._count,
        isVerified: s.kycStatus === 'APPROVED',
        isFollowing:
          !!viewerId &&
          !!(await this.prisma.storeFollow.findUnique({ where: { userId_sellerId: { userId: viewerId, sellerId: s.id } } })),
      };
    }
    return {
      userId,
      name: owner ? s?.storeName : user.displayName || 'Usuario',
      avatarUrl: owner ? (s?.logoUrl ?? null) : user.profilePictureUrl,
      memberSince: user.createdAt,
      followingCount: user._count.storeFollows,
      store,
      ...(!store ? {
        isFollowing: !!user.followsReceived?.length,
        followersCount: user._count.followsReceived,
      } : {}),
    };
  }

  // ------------------------------------------------------------------ espectador

  /** Unirse a un live: token de espectador para el WebSocket / video del microservicio. */
  async join(user: { userId: string } | null, liveId: string) {
    const live = await this.prisma.live.findUnique({
      where: { id: liveId },
      include: { seller: { select: SELLER_SELECT } },
    });
    if (!live) throw new NotFoundException(MSG_LIVE_NOT_FOUND);
    if (live.status !== LiveStatus.LIVE || !live.roomId) throw new BadRequestException(MSG_LIVE_NOT_ON_AIR);
    await assertStoreVisible(this.prisma, live.sellerId);
    this.client.assertConfigured();
    const u = user
      ? await this.prisma.user.findUnique({
          where: { id: user.userId },
          select: { id: true, displayName: true, email: true, profilePictureUrl: true, status: true },
        })
      : null;
    const isOwner = !!u && u.id === live.seller.userId;
    if (u && !isOwner) {
      const lastSeenAt = new Date();
      await this.prisma.liveViewer.upsert({
        where: { userId_liveId: { userId: u.id, liveId } },
        create: { userId: u.id, liveId, lastSeenAt },
        update: { lastSeenAt },
      });
    }
    const avatarUrl = isOwner ? live.seller.logoUrl : viewerAvatar(u);
    const token = this.client.token({
      sub: u?.id ?? null,
      liveId,
      roomId: live.roomId,
      role: 'VIEWER',
      name: u ? (isOwner ? live.seller.storeName : resolveDisplayName(u)) : 'Invitado',
      avatarUrl: avatarUrl || null,
      canInteract: !!u && u.status === 'ACTIVE',
      sellerId: live.sellerId,
    });
    return {
      liveId,
      roomId: live.roomId,
      playbackUrl: live.playbackUrl,
      wsUrl: this.client.publicWsUrl,
      token: token.token,
      tokenExpiresAt: token.expiresAt,
      canInteract: !!u && u.status === 'ACTIVE',
    };
  }

  async list(query: ListLivesQueryDto, opts: { anyStatus?: boolean; userId?: string | null; internal?: boolean } = {}) {
    const status = (query.status ?? 'LIVE') as LiveStatus;
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const q = query.q?.trim();
    if (query.scope === 'following' && !opts.userId) throw new UnauthorizedException();
    if (!opts.internal) this.searchHistory?.record(opts.userId, q, query.categoryId);
    const where: Prisma.LiveWhereInput = {
      ...(opts.anyStatus ? {} : { status }),
      ...(status === LiveStatus.SCHEDULED && !opts.anyStatus
        ? { OR: [{ scheduledAt: null }, { scheduledAt: { gte: new Date(Date.now() - 2 * 60 * 60_000) } }] }
        : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.sellerId ? { sellerId: query.sellerId } : {}),
      seller: {
        ...(opts.anyStatus || opts.internal
          ? { deletedAt: null }
          : { ...PUBLIC_SELLER, ...(await sellingStoresWhere(this.prisma)) }),
        ...(query.scope === 'following' ? { followers: { some: { userId: opts.userId! } } } : {}),
      },
      ...(q
        ? {
            AND: [
              {
                OR: [
                  { title: { contains: q, mode: 'insensitive' } },
                  { tags: { has: q.toLowerCase() } },
                  { seller: { storeName: { contains: q, mode: 'insensitive' } } },
                  { products: { some: { isActive: true, product: { title: { contains: q, mode: 'insensitive' } } } } },
                ],
              },
            ],
          }
        : {}),
    };
    const offset = (page - 1) * limit;
    const orderBy: Prisma.LiveOrderByWithRelationInput[] = opts.anyStatus
      ? [{ createdAt: 'desc' }]
      : status === LiveStatus.SCHEDULED
        ? [{ scheduledAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }]
        : [{ endedAt: 'desc' }];
    const [rows, total] =
      !opts.anyStatus && status === LiveStatus.LIVE
        ? await this.listLiveByPopularity(where, offset, limit)
        : await Promise.all([
            this.prisma.live.findMany({ where, include: LIVE_LIST_INCLUDE, orderBy, skip: offset, take: limit }),
            this.prisma.live.count({ where }),
          ]);
    const flags = await this.flags(rows, opts.userId);
    return {
      data: rows.map((r) => this.listView(r, flags)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  private async listLiveByPopularity(
    where: Prisma.LiveWhereInput,
    offset: number,
    limit: number,
  ): Promise<[LiveListRow[], number]> {
    const candidates = await this.prisma.live.findMany({
      where,
      select: { id: true, viewerCount: true, likesCount: true, startedAt: true },
      orderBy: [{ startedAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      take: LIVE_FEED_CANDIDATE_LIMIT,
    });
    const score = ({ viewerCount, likesCount }: (typeof candidates)[number]) =>
      viewerCount * LIVE_FEED_SCORE.viewerCount + likesCount * LIVE_FEED_SCORE.likesCount;
    const startedAt = (live: (typeof candidates)[number]) => live.startedAt?.getTime() ?? Number.MIN_SAFE_INTEGER;
    const ids = candidates
      .sort((a, b) => score(b) - score(a) || startedAt(b) - startedAt(a))
      .slice(offset, offset + limit)
      .map(({ id }) => id);
    if (!ids.length) return [[], candidates.length];

    const rows = await this.prisma.live.findMany({
      where: { ...where, id: { in: ids } },
      include: LIVE_LIST_INCLUDE,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return [ids.flatMap((id) => byId.get(id) ?? []), candidates.length];
  }

  private async topLikers(value: unknown, host: { userId: string; storeName: string; logoUrl: string | null }) {
    const top = parseTopLikers(value) ?? [];
    if (!top.length) return top;
    const users = await this.prisma.user.findMany({
      where: { id: { in: top.map((entry) => entry.userId) } },
      select: { id: true, displayName: true, ...avatarSelect },
    });
    const viewers = new Map(users.map((user) => [user.id, user]));
    return top.map((entry) => {
      if (entry.userId === host.userId) return { ...entry, name: host.storeName, avatarUrl: host.logoUrl };
      const viewer = viewers.get(entry.userId);
      return { ...entry, name: viewer?.displayName || entry.name, avatarUrl: viewerAvatar(viewer) };
    });
  }

  async detail(liveId: string, userId: string | null = null, admin = false) {
    const live = await this.prisma.live.findUnique({
      where: { id: liveId },
      include: { ...LIVE_LIST_INCLUDE, products: { include: CATALOG_INCLUDE } },
    });
    if (!live) throw new NotFoundException(MSG_LIVE_NOT_FOUND);
    const isOwner = !!userId && live.seller.userId === userId;
    if (!isOwner && !admin) await assertPublicStoreVisible(this.prisma, live.sellerId);
    return {
      ...this.listView(live, await this.flags([live], userId)),
      isOwner,
      roomId: live.status === LiveStatus.LIVE ? live.roomId : null,
      playbackUrl: live.status === LiveStatus.LIVE ? live.playbackUrl : null,
      peakViewers: live.peakViewers,
      totalViewers: live.totalViewers,
      commentsCount: live.commentsCount,
      endedReason: live.endedReason,
      ...(isOwner ? { giftsCoins: live.giftsCoins } : {}),
      ...(isOwner || admin ? { topLikers: await this.topLikers(live.topLikers, live.seller) } : {}),
      products: this.catalogView(live.products, live.status),
    };
  }

  async recommendationSignals(userId: string, now: Date) {
    const key = `reco:signals:${userId}`;
    const cached = await this.redis?.getJson<Awaited<ReturnType<LivesService['loadSignals']>>>(key);
    if (cached) return cached;
    const signals = await this.loadSignals(userId, now);
    await this.redis?.setJson(key, signals, 300);
    return signals;
  }

  private async loadSignals(userId: string, now: Date) {
    const recent = (days: number) => ({ gte: new Date(now.getTime() - days * 86_400_000) });
    const category = { product: { select: { subcategory: { select: { categoryId: true } } } } } as const;
    const [searches, favorites, purchases, follows, reminders, viewers] = await Promise.all([
      this.prisma.searchQuery.findMany({
        where: { userId, createdAt: recent(30) },
        select: { terms: true, categoryId: true, createdAt: true },
      }),
      this.prisma.favorite.findMany({ where: { userId, createdAt: recent(90) }, select: category }),
      this.prisma.orderTicket.findMany({
        where: {
          buyer: { userId },
          createdAt: recent(90),
          paymentStatus: { in: ['HELD_IN_ESCROW', 'RELEASED_TO_SELLER', 'PROCESSING_PAYOUT'] },
        },
        select: category,
      }),
      this.prisma.storeFollow.findMany({ where: { userId }, select: { sellerId: true } }),
      this.prisma.liveReminder.findMany({
        where: { userId, live: { status: { in: ['SCHEDULED', 'LIVE'] } } },
        select: { liveId: true },
      }),
      this.prisma.liveViewer.findMany({
        where: { userId, watchedSec: { gt: 60 }, lastSeenAt: recent(30) },
        select: { live: { select: { sellerId: true } } },
      }),
    ]);
    const categories = new Map<string, number>();
    for (const row of [...favorites, ...purchases]) {
      const id = row.product?.subcategory?.categoryId;
      if (id) categories.set(id, (categories.get(id) ?? 0) + 1);
    }
    return {
      searches: searches.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
      categories: [...categories],
      following: follows.map((row) => row.sellerId),
      reminders: reminders.map((row) => row.liveId),
      affinity: [...new Set(viewers.map((row) => row.live.sellerId))],
    };
  }

  async recommended(userId: string | null, query: RecommendedLivesQueryDto) {
    const now = new Date();
    const section = query.section ?? 'live';
    const upcoming = section === 'upcoming';
    const [signals, lives] = await Promise.all([
      userId ? this.recommendationSignals(userId, now) : undefined,
      this.prisma.live.findMany({
        where: {
          status: upcoming ? 'SCHEDULED' : 'LIVE',
          ...(upcoming ? { scheduledAt: { gte: now, lt: new Date(now.getTime() + 86_400_000) } } : {}),
          seller: {
            ...PUBLIC_SELLER,
            ...(await sellingStoresWhere(this.prisma)),
            ...(userId ? { userId: { not: userId } } : {}),
          },
        },
        include: {
          ...LIVE_LIST_INCLUDE,
          products: {
            where: { isActive: true },
            take: 30,
            select: { product: { select: { title: true, subcategory: { select: { categoryId: true } } } } },
          },
        },
      }),
    ]);
    const terms = userId ? [] : interestTerms(query.interests);
    const ranked = rankLives(
      lives.map((live) => ({
        ...live,
        storeName: live.seller.storeName,
        productTitles: live.products.map(({ product }) => product.title),
        productCategoryIds: live.products.map(({ product }) => product.subcategory.categoryId),
      })),
      { ...signals, categories: new Map(signals?.categories), terms },
      query.limit ?? 10,
      section,
      now,
    );
    const flags = signals ? { following: new Set(signals.following), reminded: new Set(signals.reminders) } : undefined;
    return {
      data: ranked.map((live) => ({ ...this.listView(live, flags), matchedInterests: live.matched, reason: live.reason })),
      personalized: terms.length > 0 || (!!signals && Object.values(signals).some((items) => items.length > 0)),
    };
  }

  async recordRecommendation(event: RecommendationEventDto, userId?: string | null) {
    if (!Object.values<string>(RECO_REASONS).includes(event.reason) && !/^Porque buscaste "[a-z0-9]+"$/.test(event.reason)) {
      throw new BadRequestException('Motivo de recomendación inválido');
    }
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: LIVE_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    if (!(await this.redis?.incrementCounter(`reco:${day}:${event.section}:${event.reason}:${event.kind}`, 180 * 86400))) {
      throw new ServiceUnavailableException('No se pudo registrar el evento');
    }
    if (userId && event.kind === 'click') {
      const live = await this.prisma.live.findUnique({ where: { id: event.liveId }, select: { categoryId: true } });
      if (live?.categoryId) this.searchHistory?.record(userId, undefined, live.categoryId);
    }
    return { ok: true };
  }

  // ------------------------------------------------------------------ compras dentro del live

  /**
   * Avisa a la sala que se vendió un producto del live y su stock nuevo (lo
   * llama el checkout al reservar stock). Nunca rompe la compra.
   */
  async onLivePurchase(items: { liveId: string; productId: string; quantity: number }[]) {
    try {
      const byLive = new Map<string, typeof items>();
      for (const i of items) byLive.set(i.liveId, [...(byLive.get(i.liveId) ?? []), i]);
      for (const [liveId, list] of byLive) {
        const live = await this.prisma.live.findUnique({ where: { id: liveId }, select: { status: true, roomId: true } });
        if (live?.status !== LiveStatus.LIVE) continue;
        const products = await this.prisma.product.findMany({
          where: { id: { in: list.map((i) => i.productId) } },
          select: { id: true, title: true, stockAvailable: true },
        });
        for (const p of products) {
          await this.client.pushEvent(live.roomId, 'product.stock', {
            liveId,
            productId: p.id,
            stockAvailable: p.stockAvailable,
          });
          await this.client.pushEvent(live.roomId, 'order.purchased', {
            liveId,
            productId: p.id,
            title: p.title,
            quantity: list.filter((i) => i.productId === p.id).reduce((a, i) => a + i.quantity, 0),
          });
        }
      }
    } catch (err) {
      this.logger.warn(`No se pudo avisar la compra al live: ${(err as Error)?.message ?? err}`);
    }
  }

  // ------------------------------------------------------------------ microservicio → back

  private async applyStats(liveId: string, d: Record<string, unknown>, final = false) {
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
    const viewers = n(d.viewerCount);
    const peak = n(d.peakViewers);
    const total = n(d.totalViewers);
    const likes = n(d.likesCount);
    const comments = n(d.commentsCount);
    const topLikers = parseTopLikers(d.topLikers);
    // Los contadores solo suben (un evento atrasado no los baja)
    await this.prisma.$executeRaw`
      UPDATE "Live" SET
        "viewerCount"   = COALESCE(${final ? 0 : viewers}::int, "viewerCount"),
        "peakViewers"   = GREATEST("peakViewers", ${peak ?? 0}::int, ${viewers ?? 0}::int),
        "totalViewers"  = GREATEST("totalViewers", ${total ?? 0}::int),
        "likesCount"    = GREATEST("likesCount", ${likes ?? 0}::int),
        "commentsCount" = GREATEST("commentsCount", ${comments ?? 0}::int),
        "topLikers"     = COALESCE(${topLikers ? JSON.stringify(topLikers) : null}::jsonb, "topLikers"),
        "updatedAt"     = NOW()
      WHERE "id" = ${liveId} AND (${final} OR "status" = 'LIVE')`;
  }

  /**
   * Eventos firmados del microservicio (POST /internal/lives/events). Se
   * deduplican por `id` 24 h. Ver docs/lives-microservicio.md §6.
   */
  async handleServiceEvent(evt: LiveServiceEventDto) {
    if (this.redis && !(await this.redis.acquire(`lives:evt:${evt.id}`, 24 * 60 * 60_000).catch(() => true)))
      return { ok: true, duplicate: true };
    const live = await this.prisma.live.findUnique({
      where: { id: evt.liveId },
      select: { id: true, status: true, roomId: true, sellerId: true, scheduleId: true },
    });
    if (!live) return { ok: false, reason: 'LIVE_NOT_FOUND' };
    if (evt.roomId && live.roomId && evt.roomId !== live.roomId) return { ok: false, reason: 'ROOM_MISMATCH' };
    const d = evt.data ?? {};
    switch (evt.type) {
      case 'stream.started':
        if (live.status === LiveStatus.SCHEDULED) {
          const transition = async (db: Prisma.TransactionClient) => {
            if (live.scheduleId)
              await db.$queryRaw`SELECT "id" FROM "LiveSchedule" WHERE "id" = ${live.scheduleId} FOR UPDATE`;
            const claim = await db.live.updateMany({
              where: { id: live.id, status: LiveStatus.SCHEDULED },
              data: {
                status: LiveStatus.LIVE,
                startedAt: evt.occurredAt ? new Date(evt.occurredAt) : new Date(),
                roomId: evt.roomId ?? live.roomId,
              },
            });
            if (claim.count && live.scheduleId)
              await db.liveSchedule.updateMany({ where: { id: live.scheduleId }, data: { missedCount: 0 } });
          };
          if (live.scheduleId) await this.prisma.$transaction(transition);
          else await transition(this.prisma);
        }
        if (live.status === LiveStatus.LIVE || live.status === LiveStatus.SCHEDULED)
          await this.programming?.enqueueFollowers(live.id);
        if (typeof d.playbackUrl === 'string')
          await this.prisma.live.update({ where: { id: live.id }, data: { playbackUrl: d.playbackUrl } });
        break;
      case 'stream.ended':
        if (live.status === LiveStatus.ENDED) {
          await this.applyStats(live.id, d, true);
        } else if (live.status === LiveStatus.LIVE) {
          const closed = await this.closeLive(live.id, typeof d.reason === 'string' ? d.reason : 'Transmisión terminada', d);
          if (!closed) await this.applyStats(live.id, d, true);
        }
        break;
      case 'live.viewer.left': {
        if (
          d.liveId !== live.id ||
          typeof d.userId !== 'string' ||
          !d.userId ||
          typeof d.watchedSec !== 'number' ||
          !Number.isInteger(d.watchedSec) ||
          d.watchedSec < 0 ||
          d.watchedSec > 2147483647
        ) {
          return { ok: false, reason: 'INVALID_VIEWER_DATA' };
        }
        const seen = evt.occurredAt ? new Date(evt.occurredAt) : new Date();
        try {
          await this.prisma.$executeRaw`
            INSERT INTO "LiveViewer" ("id", "liveId", "userId", "watchedSec", "lastSeenAt")
            SELECT ${randomUUID()}, ${live.id}, "id", ${d.watchedSec}::int, ${seen}
            FROM "User" WHERE "id" = ${d.userId}
            ON CONFLICT ("userId", "liveId") DO UPDATE SET
              "watchedSec" = GREATEST("LiveViewer"."watchedSec", EXCLUDED."watchedSec"),
              "lastSeenAt" = GREATEST("LiveViewer"."lastSeenAt", EXCLUDED."lastSeenAt")`;
          await this.redis?.deleteKey(`reco:signals:${d.userId}`);
        } catch (error) {
          await this.redis?.deleteKey(`lives:evt:${evt.id}`);
          throw error;
        }
        break;
      }
      case 'live.stats':
        if (live.status === LiveStatus.LIVE) await this.applyStats(live.id, d);
        break;
      case 'recording.ready':
        if (typeof d.replayUrl === 'string')
          await this.prisma.live.update({ where: { id: live.id }, data: { replayUrl: d.replayUrl } });
        break;
      case 'comment.flagged':
        this.logger.warn(`Comentario marcado en el live ${live.id}: ${JSON.stringify(d).slice(0, 300)}`);
        break;
    }
    return { ok: true };
  }

  /** Para el microservicio: ¿este usuario puede comentar? (bloqueado / suspendido). */
  async viewerStatus(liveId: string, userId: string) {
    const [live, user] = await Promise.all([
      this.prisma.live.findUnique({ where: { id: liveId }, select: { status: true, sellerId: true } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { status: true } }),
    ]);
    return { liveStatus: live?.status ?? null, canInteract: user?.status === 'ACTIVE' };
  }
}
