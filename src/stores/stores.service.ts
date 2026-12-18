import { storeCategories, withCategories } from './store-categories';
import { ProductCacheService } from '../products/product-cache.service';
import { LivesClientService } from '../lives/lives-client.service';
import { Logger } from '@nestjs/common';

import { invalidateStore } from '../plans/invalidate-store';
import { SearchStoresQueryDto } from './dto/search-stores.dto';
import { resolveDisplayName } from '../users/display-name.util';
import { FollowersQueryDto } from './dto/followers.dto';
import { recountFollowers } from './recount-followers';
import { assertStoreVisible, assertPublicStoreVisible, sellingStoresWhere } from '../plans/store-availability';
import { loadActiveZone, ZONE_VIEW_SELECT } from '../delivery/delivery-zones/zone.util';
import { assertSellerArea } from '../delivery/coverage.util';
import { planBenefits } from '../plans/plan-benefits.util';
import { Injectable, NotFoundException, BadRequestException, ConflictException, ForbiddenException, Inject, Optional } from '@nestjs/common';
import { isSellerIdentityRequired } from '../config/app-settings';
import { PrismaService } from '../prisma/prisma.service';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { UpdateBankDetailsDto } from './dto/update-bank-details.dto';
import { TopRatedStoresDto } from './dto/top-rated-stores.dto';
import { UpdateStoreProfileDto } from './dto/update-store-profile.dto';
import { PaymentQrDto, UpdatePaymentQrDto } from './dto/payment-qr.dto';
import { CatalogQueryDto } from './dto/catalog-query.dto';
import { BolivianDepartment, PaymentStatus, Prisma } from '@prisma/client';
import { encryptDeterministic, decrypt } from '../utils/encryption.util';

import { PaymentsService } from '../payments/payments.service';
import { StorageService } from '../storage/storage.service';
import { RedisService } from '../common/redis/redis.service';
import { productCardSelect, toProductCards } from '../products/product-card';

const paymentQrSelect = { paymentQrUrl: true, paymentQrExpiresAt: true } as const;

function paymentQrView(store: { paymentQrUrl: string | null; paymentQrExpiresAt: Date | null }): PaymentQrDto {
  return {
    imageUrl: store.paymentQrUrl,
    expiresAt: store.paymentQrExpiresAt?.toISOString() ?? null,
    expired: !!store.paymentQrExpiresAt && store.paymentQrExpiresAt.getTime() <= Date.now(),
  };
}

/** Datos públicos de una tienda (nada de KYC ni banco). */
const PUBLIC_STORE_SELECT = {
  id: true,
  storeName: true,
  logoUrl: true,
  bannerUrl: true,
  followersCount: true,
  description: true,
  department: true,
  city: true,
  kycStatus: true,
  createdAt: true,
  viewCount: true,
  ...storeCategories,
  storeCategory: { select: { id: true, name: true } },
  storeSubcategory: { select: { id: true, name: true } },
} as const;

const OWNER_STORE_SELECT = {
  ...PUBLIC_STORE_SELECT,
  pickupZoneId: true,
  pickupZone: { select: ZONE_VIEW_SELECT },
  pickupReference: true,
  pickupLat: true,
  pickupLng: true,
  pickupPhone: true,
  pickupHours: true,
  autoReplyEnabled: true,
  autoReplyTemplate: true,
} as const;

@Injectable()
export class StoresService {
  constructor(
    private prisma: PrismaService,
    private storageService: StorageService,
    private paymentsService: PaymentsService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly catalog?: ProductCacheService,
    @Optional() private readonly rooms?: LivesClientService,
  ) {}

  async liveWords(userId: string, words?: string[]) {
    const seller = await this.prisma.sellerProfile.findFirst({
      where: { userId, deletedAt: null }, select: { id: true, liveBlockedWords: true },
    });
    if (!seller) throw new NotFoundException('Tienda no encontrada');
    if (!words) return { words: seller.liveBlockedWords };
    const normalized = [...new Set(words.map(word => word.trim().toLowerCase()))];
    await this.prisma.sellerProfile.update({ where: { id: seller.id }, data: { liveBlockedWords: normalized } });
    const lives = await this.prisma.live.findMany({
      where: { sellerId: seller.id, status: 'LIVE', roomId: { not: null } }, select: { roomId: true },
    });
    for (const { roomId } of lives) {
      if (!roomId) continue;
      try {
        await this.rooms?.setBlockedWords(roomId, normalized);
      } catch (error) {
        Logger.warn('No se actualizaron las palabras de la sala ' + roomId + ': ' + String(error), StoresService.name);
      }
    }
    return { words: normalized };
  }

  async updateBankDetails(userId: string, dto: UpdateBankDetailsDto) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!seller) throw new NotFoundException('Perfil de vendedor no encontrado');

    const updated = await this.prisma.sellerProfile.update({
      where: { id: seller.id },
      data: {
        bankName: dto.bankName,
        bankAccount: encryptDeterministic(dto.bankAccount),
        bankCode: encryptDeterministic(dto.bankCode),
        accountNumber: encryptDeterministic(dto.accountNumber),
      },
      select: {
        id: true,
        bankName: true,
        bankAccount: true,
      }
    });
    await this.requeueFailedPayouts(seller.id);
    return updated;
  }

  /**
   * Pagos a la tienda que esperaban cuenta (NO_BANK_ACCOUNT) o que el banco
   * rechazó (REJECTED): al guardar la cuenta nueva vuelven al cron de
   * liberación (≤ 10 min). Un rechazo abre un intento nuevo (clave nueva); los
   * errores técnicos de la pasarela quedan para el admin.
   */
  private async requeueFailedPayouts(sellerId: string) {
    const base = { product: { sellerId }, paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: { not: null } };
    const clear = { payoutFailedAt: null, payoutFailureCode: null, payoutFailureReason: null };
    try {
      await this.prisma.orderTicket.updateMany({ where: { ...base, payoutFailureCode: 'NO_BANK_ACCOUNT' }, data: clear });
      await this.prisma.orderTicket.updateMany({ where: { ...base, payoutFailureCode: 'REJECTED' }, data: { ...clear, payoutAttempt: { increment: 1 } } });
    } catch {
      // No bloquea guardar la cuenta: el admin puede reintentar desde /admin/orders
    }
  }

  async getBankDetails(userId: string) {
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { bankName: true, bankAccount: true, bankCode: true, accountNumber: true }
    });
    if (!seller) throw new NotFoundException('Perfil de vendedor no encontrado');

    const mask = (val: string | null) => {
      if (!val) return null;
      try {
        const dec = decrypt(val);
        if (dec.length <= 4) return '****' + dec;
        return '****' + dec.slice(-4);
      } catch {
        return '****';
      }
    };

    return {
      bankName: seller.bankName,
      bankAccount: mask(seller.bankAccount),
      bankCode: mask(seller.bankCode),
      accountNumber: mask(seller.accountNumber),
    };
  }

  private async storeRatings(sellerIds: string[]) {
    const ratings = await this.prisma.review.groupBy({
      by: ['sellerId'],
      where: { sellerId: { in: sellerIds }, deletedAt: null },
      _avg: { rating: true },
      _count: { _all: true },
    });
    return new Map(ratings.map((r) => [r.sellerId, r]));
  }

  private async visibleStoresWhere(): Promise<Prisma.SellerProfileWhereInput> {
    return {
      deletedAt: null,
      user: { status: 'ACTIVE' },
      ...(await isSellerIdentityRequired(this.prisma) ? { kycStatus: 'APPROVED' as const } : {}),
      ...await sellingStoresWhere(this.prisma),
    };
  }

  async searchStores({ q = '', categoryId, limit = 20, cursor = 0 }: SearchStoresQueryDto) {
    const visible = await this.visibleStoresWhere();
    // Mantener el AND de sellingStoresWhere y tratar los comodines de LIKE como texto.
    const words = q.split(/\s+/).filter(Boolean).map((word) => ({
      storeName: { contains: word.replace(/[\\%_]/g, (c) => '\\' + c), mode: 'insensitive' as const },
    }));
    const candidates = await this.prisma.sellerProfile.findMany({
      where: { AND: [visible, ...words, ...(categoryId ? [{ categoryLinks: { some: { categoryId, category: { deletedAt: null } } } }] : [])] },
      select: { id: true, storeName: true, followersCount: true },
    });
    if (cursor >= candidates.length) return { data: [], nextCursor: null };

    const ratings = await this.storeRatings(candidates.map((s) => s.id));
    const prefix = q.toLowerCase();
    const starts = (name: string) => Number(name.toLowerCase().startsWith(prefix));
    const average = (id: string) => ratings.get(id)?._avg.rating ?? 0;
    candidates.sort((a, b) =>
      starts(b.storeName) - starts(a.storeName) ||
      b.followersCount - a.followersCount ||
      average(b.id) - average(a.id) ||
      a.id.localeCompare(b.id),
    );

    // Cargar el perfil público completo únicamente para la página solicitada.
    const ids = candidates.slice(cursor, cursor + limit).map((s) => s.id);
    const stores = await this.prisma.sellerProfile.findMany({
      where: { AND: [visible, { id: { in: ids } }] },
      select: PUBLIC_STORE_SELECT,
    });
    const byId = new Map(stores.map((s) => [s.id, s]));
    const data = ids.flatMap((sellerId) => {
      const store = byId.get(sellerId);
      if (!store) return [];
      const { storeName, logoUrl, bannerUrl, followersCount, city, department } = store;
      return [{
        sellerId, storeName, logoUrl, bannerUrl, followersCount, city, department, categories: withCategories(store).categories,
        averageRating: average(sellerId),
        totalReviews: ratings.get(sellerId)?._count._all ?? 0,
      }];
    });
    return { data, nextCursor: cursor + limit < candidates.length ? cursor + limit : null };
  }

  async getTopRatedStores(query: TopRatedStoresDto) {
    const ranking = await this.topRatedRanking(query);
    if (ranking.length || !query.city) return ranking;
    return this.topRatedRanking({ ...query, city: undefined });
  }

  private async topRatedRanking(query: TopRatedStoresDto) {
    const MIN_REVIEWS = 3;
    const limit = query.limit ?? 20;

    // Sin ciudad: ranking nacional (o del departamento). Se parte de las
    // tiendas que ya tienen el mínimo de reseñas para no cargar todas.
    let candidateIds: string[] | undefined;
    if (!query.city) {
      const withReviews = await this.prisma.review.groupBy({
        by: ['sellerId'],
        where: { deletedAt: null },
        _count: { _all: true },
        having: { sellerId: { _count: { gte: MIN_REVIEWS } } },
      });
      candidateIds = withReviews.map((r) => r.sellerId);
      if (candidateIds.length === 0) return [];
    }

    const sellers = await this.prisma.sellerProfile.findMany({
      where: {
        ...await this.visibleStoresWhere(),
        ...(query.city ? { city: { equals: query.city, mode: 'insensitive' as const } } : {}),
        ...(query.categoryId ? { categoryLinks: { some: { categoryId: query.categoryId, category: { deletedAt: null } } } } : {}),
        ...(candidateIds ? { id: { in: candidateIds } } : {}),
        ...(query.department ? { department: query.department } : {}),
      },
      select: { id: true, storeName: true, logoUrl: true, bannerUrl: true, followersCount: true, city: true, department: true, categoryLinks: PUBLIC_STORE_SELECT.categoryLinks },
    });
    if (sellers.length === 0) return [];

    const sellerIds = sellers.map((s) => s.id);
    const ratingMap = await this.storeRatings(sellerIds);

    return sellers
      .map((s) => {
        const r = ratingMap.get(s.id);
        return {
          sellerId: s.id,
          categories: withCategories(s).categories,
          storeName: s.storeName,
          logoUrl: s.logoUrl,
          bannerUrl: s.bannerUrl,
          followersCount: s.followersCount,
          city: s.city,
          department: s.department,
          averageRating: r?._avg.rating ?? 0,
          totalReviews: r?._count._all ?? 0,
        };
      })
      .filter((s) => s.totalReviews >= MIN_REVIEWS)
      .sort((a, b) => b.averageRating - a.averageRating || b.totalReviews - a.totalReviews)
      .slice(0, limit);
  }

  /** El vendedor edita el perfil público de su tienda. */
  async getPaymentQr(userId: string) {
    const store = await this.prisma.sellerProfile.findUnique({ where: { userId }, select: paymentQrSelect });
    if (!store) throw new NotFoundException('Perfil de vendedor no encontrado');
    return paymentQrView(store);
  }

  async updatePaymentQr(userId: string, dto: UpdatePaymentQrDto) {
    const expiresAt = new Date(dto.expiresAt);
    const now = new Date();
    const maximum = new Date(now);
    maximum.setUTCFullYear(now.getUTCFullYear() + 2);
    if (maximum.getUTCMonth() !== now.getUTCMonth()) maximum.setUTCDate(0);
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= now || expiresAt > maximum) {
      throw new BadRequestException('El vencimiento debe ser futuro y como máximo a 2 años');
    }
    return paymentQrView(await this.writePaymentQr(userId, dto.imageUrl, expiresAt));
  }

  async deletePaymentQr(userId: string) {
    await this.writePaymentQr(userId, null, null);
  }

  private async writePaymentQr(userId: string, paymentQrUrl: string | null, paymentQrExpiresAt: Date | null) {
    try {
      return await this.prisma.sellerProfile.update({
        where: { userId },
        data: { paymentQrUrl, paymentQrExpiresAt },
        select: paymentQrSelect,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Perfil de vendedor no encontrado');
      }
      throw error;
    }
  }

  async updateStoreProfile(userId: string, dto: UpdateStoreProfileDto) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!seller) throw new NotFoundException('Perfil de vendedor no encontrado');
    if (Object.keys(dto).length === 0) throw new BadRequestException('No enviaste ningún cambio');

    const { categoryIds, ...fields } = dto;
    const ids = categoryIds ?? (dto.storeCategoryId ? [dto.storeCategoryId] : dto.storeCategoryId === null ? [] : undefined);
    if (categoryIds) {
      const count = await this.prisma.category.count({ where: { id: { in: categoryIds }, deletedAt: null } });
      if (count !== categoryIds.length) throw new NotFoundException('Categoría no encontrada');
      fields.storeCategoryId = categoryIds[0];
    }
    dto = fields;
    const categoryId = dto.storeCategoryId ?? seller.storeCategoryId;
    if (!categoryIds && dto.storeCategoryId) {
      const cat = await this.prisma.category.findUnique({ where: { id: dto.storeCategoryId } });
      if (!cat || cat.deletedAt) throw new NotFoundException('Categoría no encontrada');
    }
    if (dto.storeSubcategoryId) {
      const sub = await this.prisma.subcategory.findUnique({ where: { id: dto.storeSubcategoryId } });
      if (!sub || sub.deletedAt) throw new NotFoundException('Subcategoría no encontrada');
      if (!categoryId || sub.categoryId !== categoryId) {
        throw new BadRequestException('La subcategoría no pertenece a la categoría de la tienda');
      }
    } else if (dto.storeCategoryId && seller.storeSubcategoryId) {
      // Si cambia la categoría, la subcategoría anterior ya no aplica
      const sub = await this.prisma.subcategory.findUnique({ where: { id: seller.storeSubcategoryId } });
      if (sub && sub.categoryId !== dto.storeCategoryId) (dto as any).storeSubcategoryId = null;
    }

    // La zona de recojo define departamento y ciudad de la tienda
    let zoneLocation: { department: BolivianDepartment; city: string } | null = null;
    if (dto.pickupZoneId) {
      const zone = await loadActiveZone(this.prisma, dto.pickupZoneId);
      zoneLocation = { department: zone.department, city: zone.city };
    }
    // 19-11: las tiendas solo pueden estar en las ciudades con delivery
    const nextDepartment = zoneLocation?.department ?? dto.department;
    const nextCity = zoneLocation?.city ?? dto.city;
    if (nextDepartment || nextCity) {
      await assertSellerArea(this.prisma, nextDepartment ?? seller.department, nextCity ?? seller.city);
    }

    try {
      const updated = await this.prisma.sellerProfile.update({
        where: { id: seller.id },
        data: {
          ...dto,
          ...(ids ? { categoryLinks: { deleteMany: {}, create: ids.map((categoryId, position) => ({ categoryId, position })) } } : {}),
          ...(zoneLocation ?? {}),
          ...(dto.storeName ? { storeName: dto.storeName.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description.replace(/<[^>]*>/g, '').trim() || null } : {}),
        },
        select: OWNER_STORE_SELECT,
      });
      invalidateStore(this.prisma, seller.id);
      const obsolete = new Set([seller.logoUrl, seller.bannerUrl].filter((url) => url && url !== updated.logoUrl && url !== updated.bannerUrl));
      for (const url of obsolete) {
        if (url) void this.storageService.deleteFile(url).catch(() => undefined);
      }
      await this.invalidatePublicStore(seller.id);
      return withCategories(updated);
    } catch (error: any) {
      if (error.code === 'P2002') throw new ConflictException('Ya existe una tienda con ese nombre');
      throw error;
    }
  }

  private invalidatePublicStore(sellerId: string) {
    if (this.catalog) return this.catalog.invalidateStore(sellerId);
    return this.cacheManager.del(`/stores/${sellerId}`);
  }

  async getStoreProfile(userId: string) {
    const profile = await this.prisma.sellerProfile.findFirst({
      where: { userId, deletedAt: null }, select: OWNER_STORE_SELECT,
    });
    if (!profile) throw new NotFoundException('Perfil de vendedor no encontrado');
    return withCategories(profile);
  }

  async followers(userId: string, { cursor, limit = 20 }: FollowersQueryDto) {
    const owner = await this.prisma.sellerProfile.findFirst({
      where: { userId, deletedAt: null }, select: { id: true },
    });
    if (!owner) throw new NotFoundException('Perfil de vendedor no encontrado');
    const where = { sellerId: owner.id, user: { deletedAt: null } };
    const page: Prisma.StoreFollowWhereInput = { ...where };
    if (cursor) {
      const [iso, id, extra] = Buffer.from(cursor, 'base64url').toString().split('|');
      const createdAt = new Date(iso);
      if (!id || extra !== undefined || !Number.isFinite(createdAt.getTime())) throw new BadRequestException('Cursor inválido');
      page.OR = [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }];
    }
    const [rows, total] = await Promise.all([
      this.prisma.storeFollow.findMany({
        where: page, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1,
        select: { id: true, createdAt: true, user: { select: {
          id: true, email: true, displayName: true, profilePictureUrl: true,
        } } },
      }),
      this.prisma.storeFollow.count({ where }),
    ]);
    const visible = rows.slice(0, limit);
    const stores = visible.length ? await this.prisma.sellerProfile.findMany({
      where: {
        userId: { in: visible.map(row => row.user.id) }, deletedAt: null,
        user: { status: 'ACTIVE' }, ...await sellingStoresWhere(this.prisma),
      },
      select: {
        userId: true, id: true, storeName: true, logoUrl: true, followersCount: true,
        followers: { where: { userId }, select: { userId: true }, take: 1 },
      },
    }) : [];
    const byUser = new Map(stores.map(({ userId, followers, ...store }) =>
      [userId, { ...store, isFollowing: followers.length > 0 }] as const));
    const last = visible[visible.length - 1];
    return {
      items: visible.map(({ user, createdAt }) => ({
        userId: user.id, displayName: resolveDisplayName(user), avatarUrl: user.profilePictureUrl,
        followedAt: createdAt, store: byUser.get(user.id) ?? null,
      })),
      nextCursor: rows.length > limit ? Buffer.from(last.createdAt.toISOString() + '|' + last.id).toString('base64url') : null,
      total,
    };
  }

  async getFollowStatus(userId: string, sellerId: string) {
    const store = await this.prisma.sellerProfile.findFirst({
      where: { id: sellerId, deletedAt: null },
      select: { followersCount: true, followers: { where: { userId }, select: { userId: true }, take: 1 } },
    });
    if (!store) throw new NotFoundException('Tienda no encontrada');
    await assertPublicStoreVisible(this.prisma, sellerId);
    return { isFollowing: store.followers.length > 0, followersCount: store.followersCount };
  }

  async setFollowing(userId: string, sellerId: string, following: boolean) {
    const result = await this.prisma.$transaction(async (tx) => {
      // Serializa el seguimiento con la baja de la cuenta.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR SHARE`;
      const [user, store] = await Promise.all([
        tx.user.findUnique({ where: { id: userId }, select: { status: true, deletedAt: true } }),
        tx.sellerProfile.findFirst({ where: { id: sellerId, deletedAt: null }, select: { userId: true } }),
      ]);
      if (user?.status !== 'ACTIVE' || user.deletedAt) throw new ForbiddenException('Tu cuenta debe estar activa');
      if (!store) throw new NotFoundException('Tienda no encontrada');
      if (following) await assertStoreVisible(tx, sellerId);
      if (store.userId === userId) throw new BadRequestException('No puedes seguir tu propia tienda');
      if (following) {
        await tx.storeFollow.createMany({ data: [{ userId, sellerId }], skipDuplicates: true });
      } else {
        await tx.storeFollow.deleteMany({ where: { userId, sellerId } });
      }
      const followersCount = await recountFollowers(tx, sellerId);
      return { followersCount };
    });
    await this.invalidatePublicStore(sellerId);
    await this.redis?.deleteKey(`market:signals:${userId}`);
    await this.redis?.deleteKey(`reco:signals:${userId}`);
    return { isFollowing: following, followersCount: result.followersCount };
  }

  async following(userId: string) {
    const rows = await this.prisma.storeFollow.findMany({
      where: { userId, seller: { deletedAt: null, ...await sellingStoresWhere(this.prisma) } },
      orderBy: { createdAt: 'desc' },
      select: { seller: { select: PUBLIC_STORE_SELECT } },
    });
    return { data: rows.map(({ seller: { kycStatus, ...seller } }) => ({ ...withCategories(seller), isVerified: kycStatus === 'APPROVED', isFollowing: true })) };
  }

  /** Perfil público de una tienda con su resumen de reseñas y cantidad de productos activos. */
  async getPublicStore(sellerId: string, admin = false) {
    const store = await this.prisma.sellerProfile.findFirst({
      where: { id: sellerId, deletedAt: null },
      select: { ...PUBLIC_STORE_SELECT, userId: true },
    });
    if (!store) throw new NotFoundException('Tienda no encontrada');

    if (!admin) await assertPublicStoreVisible(this.prisma, sellerId);
    const [rating, activeProducts] = await Promise.all([
      this.prisma.review.aggregate({ where: { sellerId, deletedAt: null }, _avg: { rating: true }, _count: true }),
      this.prisma.product.count({ where: { sellerId, status: 'ACTIVE', deletedAt: null } }),
    ]);
    const { kycStatus, ...rest } = withCategories(store);
    return {
      ...rest,
      isVerified: kycStatus === 'APPROVED',
      averageRating: rating._avg.rating ?? 0,
      totalReviews: rating._count,
      activeProducts,
    };
  }

  /** Planes visibles para las tiendas con sus opciones activas (alias de GET /plans). */
  async getSubscriptionPlans() {
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: { deletedAt: null, isActive: true, isPublic: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { options: { where: { isActive: true }, orderBy: { billingPeriod: 'asc' } } },
    });
    return plans.map((p) => ({ ...p, benefits: planBenefits(p) }));
  }

  /**
   * Catálogo de una tienda: productos activos ordenados por fecha de
   * publicación (más recientes primero), con paginación por cursor estable
   * (publishedAt, id). Con groupBy=day agrupa por día en hora de Bolivia.
   */
  async getCatalog(sellerId: string, query: CatalogQueryDto, admin = false) {
    const store = await this.prisma.sellerProfile.findFirst({ where: { id: sellerId, deletedAt: null }, select: { id: true } });
    if (!store) throw new NotFoundException('Tienda no encontrada');

    if (!admin) await assertPublicStoreVisible(this.prisma, sellerId);
    const limit = query.limit ?? 20;
    const where: Prisma.ProductWhereInput = { sellerId, status: 'ACTIVE', deletedAt: null, publishedAt: { not: null } };

    if (query.cursor) {
      const [iso, id] = Buffer.from(query.cursor, 'base64url').toString('utf8').split('|');
      const date = new Date(iso);
      if (!id || isNaN(date.getTime())) throw new BadRequestException('Cursor inválido');
      where.OR = [{ publishedAt: { lt: date } }, { publishedAt: date, id: { lt: id } }];
    }

    // Tarjetas livianas (mismo formato que GET /products): fallo B3
    const rows = await this.prisma.product.findMany({
      where,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: productCardSelect(),
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    const data = await toProductCards(this.prisma, page);
    const nextCursor = hasMore && last?.publishedAt
      ? Buffer.from(`${last.publishedAt.toISOString()}|${last.id}`, 'utf8').toString('base64url')
      : null;

    if (query.groupBy !== 'day') return { data, nextCursor };

    const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' });
    const groups: { date: string; products: typeof data }[] = [];
    for (const p of data) {
      const date = dayOf.format(new Date(p.publishedAt!));
      const g = groups[groups.length - 1];
      if (g && g.date === date) g.products.push(p);
      else groups.push({ date, products: [p] });
    }
    return { groups, nextCursor };
  }
}
