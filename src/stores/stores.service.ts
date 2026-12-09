import { assertStoreVisible, sellingStoresWhere } from '../plans/store-availability';
import { loadActiveZone, ZONE_VIEW_SELECT } from '../delivery/delivery-zones/zone.util';
import { assertSellerArea } from '../delivery/coverage.util';
import { planBenefits } from '../plans/plan-benefits.util';
import { Injectable, NotFoundException, BadRequestException, ConflictException, ForbiddenException, Inject, Optional } from '@nestjs/common';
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
  storeCategory: { select: { id: true, name: true } },
  storeSubcategory: { select: { id: true, name: true } },
} as const;

@Injectable()
export class StoresService {
  constructor(
    private prisma: PrismaService,
    private storageService: StorageService,
    private paymentsService: PaymentsService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    @Optional() private readonly redis?: RedisService,
  ) {}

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

  async getTopRatedStores(query: TopRatedStoresDto) {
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
        deletedAt: null,
        kycStatus: 'APPROVED',
        ...await sellingStoresWhere(this.prisma),
        ...(query.city ? { city: { equals: query.city, mode: 'insensitive' as const } } : {}),
        ...(candidateIds ? { id: { in: candidateIds } } : {}),
        ...(query.department ? { department: query.department } : {}),
      },
      select: { id: true, storeName: true, logoUrl: true, bannerUrl: true, city: true, department: true },
    });
    if (sellers.length === 0) return [];

    const sellerIds = sellers.map((s) => s.id);
    const ratings = await this.prisma.review.groupBy({
      by: ['sellerId'],
      where: { sellerId: { in: sellerIds }, deletedAt: null },
      _avg: { rating: true },
      _count: { _all: true },
    });
    const ratingMap = new Map(ratings.map((r) => [r.sellerId, r]));

    return sellers
      .map((s) => {
        const r = ratingMap.get(s.id);
        return {
          sellerId: s.id,
          storeName: s.storeName,
          logoUrl: s.logoUrl,
          bannerUrl: s.bannerUrl,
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

    const categoryId = dto.storeCategoryId ?? seller.storeCategoryId;
    if (dto.storeCategoryId) {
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
          ...(zoneLocation ?? {}),
          ...(dto.storeName ? { storeName: dto.storeName.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description.replace(/<[^>]*>/g, '').trim() || null } : {}),
        },
        select: {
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
        },
      });
      const obsolete = new Set([seller.logoUrl, seller.bannerUrl].filter((url) => url && url !== updated.logoUrl && url !== updated.bannerUrl));
      for (const url of obsolete) {
        if (url) void this.storageService.deleteFile(url).catch(() => undefined);
      }
      await this.invalidatePublicStore(seller.id);
      return updated;
    } catch (error: any) {
      if (error.code === 'P2002') throw new ConflictException('Ya existe una tienda con ese nombre');
      throw error;
    }
  }

  private invalidatePublicStore(sellerId: string) {
    return this.cacheManager.del(`/stores/${sellerId}`);
  }

  async getFollowStatus(userId: string, sellerId: string) {
    const store = await this.prisma.sellerProfile.findFirst({
      where: { id: sellerId, deletedAt: null },
      select: { followersCount: true, followers: { where: { userId }, select: { userId: true }, take: 1 } },
    });
    if (!store) throw new NotFoundException('Tienda no encontrada');
    await assertStoreVisible(this.prisma, sellerId);
    return { isFollowing: store.followers.length > 0, followersCount: store.followersCount };
  }

  async setFollowing(userId: string, sellerId: string, following: boolean) {
    const result = await this.prisma.$transaction(async (tx) => {
      const [user, store] = await Promise.all([
        tx.user.findUnique({ where: { id: userId }, select: { status: true } }),
        tx.sellerProfile.findFirst({ where: { id: sellerId, deletedAt: null }, select: { userId: true } }),
      ]);
      if (user?.status !== 'ACTIVE') throw new ForbiddenException('Tu cuenta debe estar activa');
      if (!store) throw new NotFoundException('Tienda no encontrada');
      if (following) await assertStoreVisible(tx, sellerId);
      if (store.userId === userId) throw new BadRequestException('No puedes seguir tu propia tienda');
      const change = following
        ? await tx.storeFollow.createMany({ data: [{ userId, sellerId }], skipDuplicates: true })
        : await tx.storeFollow.deleteMany({ where: { userId, sellerId } });
      const where = { id: sellerId };
      const select = { followersCount: true };
      const { followersCount } = change.count
        ? await tx.sellerProfile.update({ where, select, data: { followersCount: { increment: following ? 1 : -1 } } })
        : await tx.sellerProfile.findUniqueOrThrow({ where, select });
      return { followersCount, changed: change.count > 0 };
    });
    if (result.changed) await this.invalidatePublicStore(sellerId);
    await this.redis?.deleteKey(`reco:signals:${userId}`);
    return { isFollowing: following, followersCount: result.followersCount };
  }

  async following(userId: string) {
    const rows = await this.prisma.storeFollow.findMany({
      where: { userId, seller: { deletedAt: null, ...await sellingStoresWhere(this.prisma) } },
      orderBy: { createdAt: 'desc' },
      select: { seller: { select: PUBLIC_STORE_SELECT } },
    });
    return { data: rows.map(({ seller: { kycStatus, ...seller } }) => ({ ...seller, isVerified: kycStatus === 'APPROVED', isFollowing: true })) };
  }

  /** Perfil público de una tienda con su resumen de reseñas y cantidad de productos activos. */
  async getPublicStore(sellerId: string, admin = false) {
    const store = await this.prisma.sellerProfile.findFirst({
      where: { id: sellerId, deletedAt: null },
      select: { ...PUBLIC_STORE_SELECT, userId: true },
    });
    if (!store) throw new NotFoundException('Tienda no encontrada');

    if (!admin) await assertStoreVisible(this.prisma, sellerId);
    const [rating, activeProducts] = await Promise.all([
      this.prisma.review.aggregate({ where: { sellerId, deletedAt: null }, _avg: { rating: true }, _count: true }),
      this.prisma.product.count({ where: { sellerId, status: 'ACTIVE', deletedAt: null } }),
    ]);
    const { kycStatus, ...rest } = store;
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

    if (!admin) await assertStoreVisible(this.prisma, sellerId);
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
