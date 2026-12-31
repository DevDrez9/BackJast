import {businessSelect} from '../products/product-card';
import { storeCategories, withCategories } from '../stores/store-categories';
import { HOME_CATALOG_VERSION } from '../products/product-cache.service';
import { createHash } from 'crypto';
import { pausedStores } from '../plans/store-availability';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { BolivianDepartment, FeaturedTarget, Prisma, ViewTarget } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { FeaturedService } from '../featured/featured.service';
import { normalizeCity } from '../delivery/shipment-state';
import { HomeFeaturedQueryDto, HomeOffersQueryDto } from './home.dto';
import { visibleUser } from '../users/user-follow.util';
import { cityKey, METRO_AREAS } from '../delivery/zones';
import { availabilityOf, salesBlockedSellers } from '../plans/sales-limit.util';
import { rotationSeed, spreadBySeller, weightedShuffle } from '../common/weighted-shuffle';

const TRENDING_DAYS = 7;
const CACHE_TTL_MS = 3 * 60 * 1000;

const PRODUCT_CARD = {
  business:businessSelect,
  id: true,
  audience: true,
  title: true,
  price: true,
  imageUrls: true,
  department: true,
  city: true,
  stockAvailable: true,
  viewCount: true,
  publishedAt: true,
  sellerId: true,
  seller: { select: { storeName: true, logoUrl: true, followersCount: true } },
  // Oferta ACTIVE (el cron de ofertas pasa a EXPIRED las vencidas cada minuto)
  offers: { where: { status: 'ACTIVE' as const }, take: 1 },
} satisfies Prisma.ProductSelect;

const STORE_CARD = {
  id: true,
  storeName: true,
  followersCount: true,
  logoUrl: true,
  bannerUrl: true,
  department: true,
  city: true,
  viewCount: true,
  createdAt:true,
  kycStatus: true,
  ...storeCategories,
  storeCategory: { select: { id: true, name: true } },
} satisfies Prisma.SellerProfileSelect;

/**
 * Portada: primero los destacados PAGADOS vigentes (marcados sponsored=true),
 * luego una selección rotativa de candidatos orgánicos.
 */
@Injectable()
export class HomeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsService,
    private readonly featured: FeaturedService,
    @Optional() @Inject(CACHE_MANAGER) private readonly cache?: Cache,
  ) {}

  async getFeatured(query: HomeFeaturedQueryDto, seed = rotationSeed()) {
    const type = query.type ?? 'products';
    const limit = query.limit ?? 12;
    const pausedIds = (await pausedStores(this.prisma)).map(({ id }) => id).sort();
    const availabilityKey = createHash('sha256').update(JSON.stringify(pausedIds)).digest('hex');
    const version = await this.cache?.get<string>(HOME_CATALOG_VERSION).catch(() => undefined);
    const key = `home:featured:v2:${type}:${query.department ?? ''}:${normalizeCity(query.city)}:${limit}:${availabilityKey}:${version ?? ''}`;
    try {
      const cached = (await this.cache?.get(key)) as { type: string; items: any[] } | undefined;
      if (cached?.items) {
        const result = await this.selectFeatured(cached, limit, seed);
        const ids = result.items.map(item => type === 'stores' ? item.id : item.sellerId);
        const stores = await this.prisma.sellerProfile.findMany({
          where: { id: { in: [...new Set(ids)] } }, select: { id: true, followersCount: true },
        });
        const counts = new Map(stores.map(store => [store.id, store.followersCount]));
        return {
          ...result,
          items: result.items.map(item => type === 'stores'
            ? { ...item, followersCount: counts.get(item.id) }
            : { ...item, seller: { ...item.seller, followersCount: counts.get(item.sellerId) } }),
        };
      }
    } catch {
      /* cache opcional */
    }

    const result = type === 'stores'
      ? { type, items: await this.featuredStores(query.department, query.city, limit) }
      : { type, items: await this.featuredProducts(query.department, query.city, limit) };

    try {
      await this.cache?.set(key, result, CACHE_TTL_MS);
    } catch {
      /* cache opcional */
    }
    return this.selectFeatured(result, limit, seed);
  }

  async getOffers({ department, city, limit = 50 }: HomeOffersQueryDto, seed = rotationSeed()) {
    const paused = await pausedStores(this.prisma);
    const availabilityKey = createHash('sha256').update(JSON.stringify(paused.map(({ id }) => id).sort())).digest('hex');
    const version = await this.cache?.get<string>(HOME_CATALOG_VERSION).catch(() => undefined);
    const key = `home:offers:v2:products:${availabilityKey}:${version ?? ''}`;
    const active = { status: 'ACTIVE', deletedAt: null } satisfies Prisma.OfferWhereInput;
    let ids = await this.cache?.get<string[]>(key).catch(() => undefined);
    if (!ids) {
      const candidates = await this.prisma.offer.findMany({
        where: active,
        distinct: ['productId'],
        select: { productId: true },
      });
      ids = candidates.map(({ productId }) => productId);
      await this.cache?.set(key, ids, CACHE_TTL_MS).catch(() => undefined);
    }
    if (!ids.length) return { type: 'products' as const, items: [] };

    const blocked = await salesBlockedSellers(this.prisma, paused);
    const products = await this.prisma.product.findMany({
      where: {
        ...this.productWhere(),
        id: { in: ids },
        sellerId: { notIn: [...blocked.keys()] },
        seller: { deletedAt: null, user: visibleUser() },
      },
      orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
      select: { ...PRODUCT_CARD, offers: { where: active, orderBy: { startsAt: 'desc' } } },
    });
    const now = new Date();
    const requestedCity = cityKey(city);
    const areas = Object.entries(METRO_AREAS);
    const cityArea = areas.find(([region, groups]) => (!department || region === department)
      && groups.some((group) => group.cities.some((name) => cityKey(name) === requestedCity)));
    const nearby = cityArea?.[1].find((group) => group.cities.some((name) => cityKey(name) === requestedCity));
    const localCities = new Set((nearby?.cities ?? []).map(cityKey));
    const groups: (typeof products)[] = [[], [], []];
    for (const product of products) {
      const offer = product.offers.find((offer) => offer.startsAt <= now && (!offer.endsAt || offer.endsAt > now)
        && (offer.salesLimit === null || offer.unitsSold < offer.salesLimit));
      if (!offer) continue;
      const productCity = cityKey(product.city);
      const local = requestedCity && (!department || product.department === department)
        && (productCity === requestedCity || (product.department === cityArea?.[0] && localCities.has(productCity)));
      const group = local ? 0 : (department ?? cityArea?.[0]) === product.department ? 1 : 2;
      groups[group].push({ ...product, offers: [offer] });
    }

    const items = groups.flatMap((group) => {
      const weights = new Map(group.map((item, index) => [item.id, 1 + (group.length - index) / group.length]));
      return spreadBySeller(weightedShuffle(group, seed, (item) => weights.get(item.id)!));
    }).slice(0, limit).map((product) => ({ ...product, ...availabilityOf(product, blocked), sponsored: false as const }));
    return { type: 'products' as const, items };
  }

  private async selectFeatured(pool: { type: string; items: any[] }, limit: number, seed: string) {
    const { type, items } = await this.applySalesLimit(pool);
    const sponsored = items.filter(item => item.sponsored);
    const organic = items.filter(item => !item.sponsored);
    const remaining = limit - sponsored.length;
    if (remaining <= 0) return { type, items: sponsored };

    const weights = new Map(organic.map((item, index) => [item.id, 1 + (organic.length - index) / organic.length]));
    const shuffled = weightedShuffle(organic, seed, item => weights.get(item.id)!);
    if (type === 'stores') return { type, items: [...sponsored, ...shuffled.slice(0, remaining)] };

    // La racha orgánica cuenta desde la última tienda pagada.
    const lastSeller = sponsored.at(-1)?.sellerId;
    const tail = sponsored.slice(-2).filter(item => item.sellerId === lastSeller);
    const spread = spreadBySeller([...tail, ...shuffled]);
    return { type, items: [...sponsored, ...spread.slice(tail.length, tail.length + remaining)] };
  }

  /** Aplica el bloqueo de ventas antes de elegir los destacados. */
  private async applySalesLimit<T extends { type: string; items: any[] }>(result: T): Promise<T> {
    const blocked = await salesBlockedSellers(this.prisma);
    if (result.type === 'stores') {
      return blocked.size ? { ...result, items: result.items.filter((s) => !blocked.has(s.id)) } : result;
    }
    return {
      ...result,
      items: result.items.filter((p) => !blocked.has(p.sellerId)).map((p) => ({ ...p, ...availabilityOf(p, blocked) })),
    };
  }

  private productWhere(department?: BolivianDepartment, city?: string): Prisma.ProductWhereInput {
    return {
      status: 'ACTIVE',
      deletedAt: null,
      stockAvailable: { gt: 0 },
      seller: { deletedAt: null },
      ...(department ? { department } : {}),
      ...(city ? { city: { equals: city.trim(), mode: 'insensitive' } } : {}),
    };
  }

  private storeWhere(department?: BolivianDepartment, city?: string): Prisma.SellerProfileWhereInput {
    return {
      deletedAt: null,
      products: { some: { status: 'ACTIVE', deletedAt: null } },
      ...(department ? { department } : {}),
      ...(city ? { city: { equals: city.trim(), mode: 'insensitive' } } : {}),
    };
  }

  async featuredProducts(department: BolivianDepartment | undefined, city: string | undefined, limit: number) {
    // Tiendas que llegaron al límite de ventas del plan: fuera de la portada mientras dure el bloqueo (BN1)
    const blocked = await salesBlockedSellers(this.prisma);
    const blockedIds = [...blocked.keys()];
    const baseWhere: Prisma.ProductWhereInput = {
      ...this.productWhere(department, city),
      ...(blockedIds.length ? { sellerId: { notIn: blockedIds } } : {}),
    };
    const sponsoredRefs = await this.featured.getActiveSponsored(FeaturedTarget.PRODUCT, department, Infinity);
    const sponsored = sponsoredRefs.length
      ? await this.prisma.product.findMany({
          where: { ...baseWhere, id: { in: sponsoredRefs.map((p) => p.productId!).filter(Boolean) } },
          select: PRODUCT_CARD,
        })
      : [];
    // respetar el orden de rotación
    const sponsoredById = new Map(sponsored.map(p => [p.id, p]));
    const taken = new Set<string>();
    const sponsoredOrdered = sponsoredRefs
      .map(r => sponsoredById.get(r.productId!))
      .filter((p): p is (typeof sponsored)[number] => !!p && !taken.has(p.id) && !!taken.add(p.id));

    const remaining = Math.max(60, limit * 3);
    let organic: typeof sponsored = [];
    if (remaining > 0) {
      const top = await this.analytics.topByViews(ViewTarget.PRODUCT, TRENDING_DAYS, remaining * 4 + taken.size);
      const ids = top.map((t) => t.id).filter((id) => !taken.has(id));
      const found = await this.prisma.product.findMany({ where: { ...baseWhere, id: { in: ids } }, select: PRODUCT_CARD });
      organic = ids.map((id) => found.find((p) => p.id === id)).filter((p): p is (typeof found)[number] => !!p).slice(0, remaining);

      if (organic.length < remaining) {
        const exclude = [...taken, ...organic.map((p) => p.id)];
        const fill = await this.prisma.product.findMany({
          where: { ...baseWhere, publishedAt: {gte:new Date(Date.now()-TRENDING_DAYS*86400000)}, id: { notIn: exclude } },
          orderBy: [{ publishedAt: 'desc' }],
          take: remaining - organic.length,
          select: PRODUCT_CARD,
        });
        organic = [...organic, ...fill];
      }
    }

    return [
      ...sponsoredOrdered.map((p) => ({ ...p, ...availabilityOf(p, blocked), sponsored: true })),
      ...organic.map((p) => ({ ...p, ...availabilityOf(p, blocked), sponsored: false })),
    ];
  }

  async featuredStores(department: BolivianDepartment | undefined, city: string | undefined, limit: number) {
    const blockedIds = [...(await salesBlockedSellers(this.prisma)).keys()];
    const baseWhere: Prisma.SellerProfileWhereInput = {
      ...this.storeWhere(department, city),
      ...(blockedIds.length ? { AND: [{ id: { notIn: blockedIds } }] } : {}),
    };
    const sponsoredRefs = await this.featured.getActiveSponsored(FeaturedTarget.STORE, department, Infinity);
    const sponsored = sponsoredRefs.length
      ? await this.prisma.sellerProfile.findMany({
          where: { ...baseWhere, id: { in: sponsoredRefs.map((s) => s.sellerId) } },
          select: STORE_CARD,
        })
      : [];
    const seen = new Set<string>();
    const sponsoredOrdered = sponsoredRefs
      .map((r) => sponsored.find((s) => s.id === r.sellerId))
      .filter((s): s is (typeof sponsored)[number] => !!s && !seen.has(s.id) && !!seen.add(s.id));

    const remaining = Math.max(60, limit * 3);
    let organic: typeof sponsored = [];
    if (remaining > 0) {
      const top = await this.analytics.topByViews(ViewTarget.STORE, TRENDING_DAYS, remaining * 4 + seen.size);
      const ids = top.map((t) => t.id).filter((id) => !seen.has(id));
      const found = await this.prisma.sellerProfile.findMany({ where: { ...baseWhere, id: { in: ids } }, select: STORE_CARD });
      organic = ids.map((id) => found.find((s) => s.id === id)).filter((s): s is (typeof found)[number] => !!s).slice(0, remaining);
      if (organic.length < remaining) {
        const exclude = [...seen, ...organic.map((s) => s.id)];
        const fill = await this.prisma.sellerProfile.findMany({
          where: { ...baseWhere, createdAt: {gte:new Date(Date.now()-TRENDING_DAYS*86400000)}, id: { notIn: exclude } },
          orderBy: [{ createdAt: 'desc' }],
          take: remaining - organic.length,
          select: STORE_CARD,
        });
        organic = [...organic, ...fill];
      }
    }

    const strip = ({ kycStatus, ...s }: (typeof sponsored)[number]) => ({ ...withCategories(s), isVerified: kycStatus === 'APPROVED' });
    return [
      ...sponsoredOrdered.map((s) => ({ ...strip(s), sponsored: true })),
      ...organic.map((s) => ({ ...strip(s), sponsored: false })),
    ];
  }
}
