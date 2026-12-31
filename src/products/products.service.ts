import { marketInterest, marketInterestProfile, orderedHits, type Blocks } from './market-interest';
import { rotationSeed, spreadBySeller, weightedShuffle } from '../common/weighted-shuffle';
import { RedisService } from '../common/redis/redis.service';
import { assertStoreActive, assertPublicStoreVisible, pausedStores } from '../plans/store-availability';
import { UpdateProductDto } from './dto/update-product.dto';
import { isPaymentsEnabled } from '../config/payments-enabled';
import { assertProductPrices } from './max-price.util';
import { assertSellerArea } from '../delivery/coverage.util';
import { PUBLIC_CATEGORY_SELECT, PUBLIC_SUBCATEGORY_SELECT } from '../categories/category-select';
import { Injectable, NotFoundException, BadRequestException, Logger, Inject, Optional } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { resolveSellerTerms } from '../plans/commission.util';
import { availabilityOf, salesBlockedSellers } from '../plans/sales-limit.util';
import { isProductMeasurementsRequired, isSellerIdentityRequired } from '../config/app-settings';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import type { Cache } from 'cache-manager';
import { CreateProductDto } from './dto/create-product.dto';
import { SearchProductDto } from './dto/search-product.dto';
import { Prisma, ProductStatus } from '@prisma/client';
import { measurementsRequired, validateMeasurements } from './validators/measurements.validator';
import { MeiliSearchService } from '../search/meili-search.service';
import { meiliQuote } from '../search/search-document';
import {
  activeOfferWhere,
  loadSellerRatings,
  productCardSelect, businessSelect,
  stripInternalProductFields,
  toProductCards,
} from './product-card';
import { productSizes } from './sizes.util';
import { marginPercent, netOf, profitOf } from '../common/utils/earnings.util';
import { storeWhatsappPhone, whatsappSettingsSelect } from '../stores/store-whatsapp';
import { sanitizeText } from '../common/utils/content-filter.util';

/** El dueño pide el valor de compra (oculto por defecto con el omit global de PrismaService). */
const WITH_COST = { costPrice: false } as const;

/**
 * Valor de compra y ganancia por unidad para el DUEÑO de la tienda:
 * - `unitNet`: lo que recibe por unidad al precio de lista, tras la comisión del plan.
 * - `unitProfit`: unitNet − costPrice (null sin costo cargado).
 * - `marginPercent`: unitProfit / price × 100.
 * Las ventas reales (con ofertas y la comisión congelada) están en
 * GET /orders/my-sales y GET /stores/me/earnings.
 */
export function withCostInfo<T extends { price: Prisma.Decimal | number | string; costPrice?: Prisma.Decimal | number | string | null }>(
  product: T,
  commissionPercentage: Prisma.Decimal | number | string | null | undefined,
) {
  const costPrice = product.costPrice == null ? null : new Prisma.Decimal(product.costPrice);
  const unitNet = netOf(product.price, commissionPercentage);
  const unitProfit = profitOf(unitNet, costPrice);
  return {
    ...product,
    costPrice,
    commissionPercentage: commissionPercentage == null ? null : new Prisma.Decimal(commissionPercentage),
    unitNet,
    unitProfit,
    marginPercent: marginPercent(unitProfit, product.price),
  };
}

/**
 * Palabras de búsqueda para Postgres: minúsculas, sin signos, máx. 6, y con un
 * singular simple ("faldas" → "falda", "celulares" → "celular") para que el
 * plural encuentre el título en singular. Cada palabra debe aparecer (AND) en
 * el título, la descripción, la subcategoría, la categoría o la tienda.
 */
export function searchTerms(q: string): string[] {
  const words = q
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}-]/gu, ''))
    .filter((w) => w.length >= 2)
    .slice(0, 6)
    .map((w) => (w.length > 5 && w.endsWith('es') ? w.slice(0, -2) : w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w));
  const unique = [...new Set(words)];
  return unique.length ? unique : [q.trim()];
}

export function textSearchWhere(q: string): Prisma.ProductWhereInput[] {
  return searchTerms(q).map((t) => {
    const c = { contains: t, mode: 'insensitive' as const };
    return {
      OR: [
        { title: c },
        { description: c },
        { subcategory: { name: c } },
        { subcategory: { category: { name: c } } },
        { seller: { storeName: c } },
      ],
    };
  });
}

/** Cursores por offset de Meili y del catálogo rotativo. */
const MEILI_CURSOR = /^m:(\d+)$/;
const MIX_CURSOR = /^x:([a-z0-9]{6,16}):(\d{1,6})$/;
const MIX_CANDIDATES = {
  id: true, sellerId: true, publishedAt: true, viewCount: true, subcategoryId: true, audience: true,
  subcategory: { select: { categoryId: true } },
} satisfies Prisma.ProductSelect;
type MixPool = { asOf: number; rows: Prisma.ProductGetPayload<{ select: typeof MIX_CANDIDATES }>[] };

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(
    private prisma: PrismaService,
    private storageService: StorageService,
    @Inject('CACHE_MANAGER') private cacheManager: Cache,
    @Optional() private notifications?: NotificationsService,
    // Índice de búsqueda (MeiliSearch). Sin él, la búsqueda por texto usa Postgres.
    @Optional() private searchIndex?: MeiliSearchService,
    @Optional() private redis?: RedisService,
  ) {}

  async createProduct(userId: string, dto: CreateProductDto) {
    const { variants, ...fields } = dto;
    // 1. Obtener el perfil de vendedor y su plan
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      include: { plan: true, storeCategory: true }
    });
    if (!seller) throw new NotFoundException('Perfil de vendedor no encontrado');
    await assertStoreActive(this.prisma, seller.id);
    await assertProductPrices(this.prisma, [dto.price, ...(variants ?? []).map(({ price }) => price)]);

    if (seller.kycStatus !== 'APPROVED' && await isSellerIdentityRequired(this.prisma)) {
      throw new BadRequestException('Debes tener el KYC aprobado antes de publicar productos.');
    }
    if (isPaymentsEnabled() && !seller.accountNumber) {
      throw new BadRequestException('Debes configurar una cuenta bancaria antes de publicar productos.');
    }
    // 19-11: solo se vende desde las ciudades con delivery (La Paz, Cochabamba, Santa Cruz)
    await assertSellerArea(this.prisma, dto.department, dto.city);

    // Especificaciones de talla: obligatorias para prendas (subcategoría con
    // medidas), categorías que las exigen y tiendas de ropa
    const subcategory = await this.prisma.subcategory.findUnique({ where: { id: dto.subcategoryId }, include: { category: true } });
    if (!subcategory || subcategory.deletedAt) throw new NotFoundException('Subcategoría no encontrada o inválida');
    const measurements = validateMeasurements(dto.measurements, {
      required: (await isProductMeasurementsRequired(this.prisma)) && measurementsRequired({
        subcategoryFields: subcategory.measurementFields,
        productCategoryRequires: subcategory.category?.requiresMeasurements,
        storeCategoryRequires: seller.storeCategory?.requiresMeasurements,
      }),
      fields: subcategory.measurementFields,
    });

    // 2. Transacción para asegurar el límite de productos de forma atómica
    let product;
    try {
      product = await this.prisma.$transaction(async (prisma) => {
        await checkBusiness(prisma, seller.id, dto.businessId);
        if (seller.plan.activeProductsLimit !== null) {
          const activeProductsCount = await prisma.product.count({
            where: { sellerId: seller.id, status: 'ACTIVE' }
          });
          
          if (activeProductsCount >= seller.plan.activeProductsLimit) {
            throw new BadRequestException('Has alcanzado el límite de productos activos de tu plan actual');
          }
        }
        
        return prisma.product.create({
          data: {
            ...fields,
            ...(variants?.length ? { variants: { create: variants } } : {}),
            measurements: (measurements as Prisma.InputJsonObject | null) ?? Prisma.DbNull,
            sellerId: seller.id,
            publishedAt: new Date(), // se crea ACTIVE: queda publicado ahora
          },
          include: { subcategory: true },
          omit: WITH_COST,
        });
      }, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable
      });
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (error.code === 'P2003') {
        throw new NotFoundException('Subcategoría no encontrada o inválida');
      }
      throw error;
    }

    this.syncToMeiliSearch(product);
    return withCostInfo(product, (await resolveSellerTerms(this.prisma, seller.id)).commissionPercentage);
  }

  /**
   * Catálogo público. Por defecto devuelve TARJETAS (ver product-card.ts);
   * `view=full` mantiene temporalmente el formato anterior (producto completo).
   *
   * Texto (`q`): primero MeiliSearch (relevancia). Si Meili no está
   * habilitado, falla o no encuentra nada, se busca en Postgres palabra por
   * palabra — así un índice vacío o desincronizado nunca deja la búsqueda en 0
   * (fallo B1). Si Postgres sí encuentra, se avisa al índice para que se revise.
   */
  async searchProducts(query: SearchProductDto, admin = false, userId?: string) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const view = query.view ?? 'card';
    const q = query.q?.trim() || undefined;
    const mix = query.sort === 'mix' && !q && !query.sellerId;
    const sort = query.sort === 'mix' ? undefined : query.sort;
    const meiliCursor = query.cursor ? MEILI_CURSOR.exec(query.cursor) : null;
    const cursorOffset = meiliCursor ? Number(meiliCursor[1]) : null;
    const idCursor = query.cursor && !meiliCursor ? query.cursor : undefined;

    const where: Prisma.ProductWhereInput = { status: 'ACTIVE', deletedAt: null };
    let blocks: Blocks = [];
    if (userId && !admin && !mix && !sort && !query.sellerId) {
      try {
        blocks = await marketInterest(this.prisma, this.redis, userId, q);
      } catch (error) {
        this.logger.warn('No se pudo personalizar el catálogo: ' + String(error));
      }
    }
    if (query.audience) where.audience = query.audience;
    if (query.department) where.department = query.department;
    if (query.city) where.city = { contains: query.city, mode: 'insensitive' };
    if (query.subcategoryId) {
      where.subcategoryId = query.subcategoryId;
    } else if (query.categoryId) {
      // Categoría padre: productos de todas sus subcategorías
      where.subcategory = { categoryId: query.categoryId };
    }
    if (query.businessId) where.businessId = query.businessId;
    if (query.sellerId) where.sellerId = query.sellerId;
    // N2 del 19-11: las tiendas que llegaron al límite de ventas de su plan no
    // salen en el catálogo ni en la búsqueda (igual que en destacados). En la
    // página de la tienda (?sellerId) siguen, con `purchasable: false`.
    const paused = admin ? [] : await pausedStores(this.prisma);
    const blockedIds = query.sellerId ? paused.map(({ id }) => id) : [...(await salesBlockedSellers(this.prisma, paused)).keys()];
    if (blockedIds.length) where.sellerId = { notIn: blockedIds, ...(query.sellerId ? { equals: query.sellerId } : {}) };

    if (mix) {
      return this.searchMixedProducts({ ...where, stockAvailable: { gt: 0 } }, view, page, limit, query.cursor, admin ? undefined : userId);
    }

    // 1) MeiliSearch (el filtro por tienda y el cursor por id van siempre por Postgres)
    let meiliMissed = false;
    // N7 del 19-11: cualquier fallo del camino de MeiliSearch (también al armar las
    // tarjetas) cae a Postgres en vez de responder 500.
    try {
      if (!admin && q && this.searchIndex?.enabled && !query.sellerId && !query.businessId && !idCursor) {
        const offset = cursorOffset ?? (page - 1) * limit;
        const hits = await orderedHits(blocks, offset, limit, (extra, skip, take) => this.searchIndex!.search(q, {
          limit: take,
          ...(blocks.length ? { exact: true } : {}),
          offset: skip,
          sort,
          filter: [
            ...extra,
            query.audience ? `audience = ${meiliQuote(query.audience)}` : '',
            query.department ? `department = ${meiliQuote(query.department)}` : '',
            query.city ? `city = ${meiliQuote(query.city)}` : '',
            query.subcategoryId
              ? `subcategoryId = ${meiliQuote(query.subcategoryId)}`
              : query.categoryId
                ? `categoryId = ${meiliQuote(query.categoryId)}`
                : '',
            blockedIds.length ? `sellerId NOT IN [${blockedIds.map(meiliQuote).join(', ')}]` : '',
          ].filter(Boolean),
        }));
        if (hits && hits.ids.length > 0) {
          const rows = await this.prisma.product.findMany({
            where: { ...where, id: { in: hits.ids } },
            ...this.listArgs(view),
          } as any);
          const byId = new Map((rows as any[]).map((r) => [r.id, r]));
          const ordered = hits.ids.map((id) => byId.get(id)).filter(Boolean);
          return {
            data: await this.toListItems(ordered, view),
            total: hits.total,
            page,
            limit,
            nextCursor: offset + limit < hits.total ? `m:${offset + limit}` : null,
            searchEngine: 'meilisearch' as const,
          };
        }
        meiliMissed = hits !== null; // respondió, pero sin resultados
      }
    } catch (err) {
      this.logger.warn(`Búsqueda «${q}» por MeiliSearch falló, se usa Postgres: ${(err as Error)?.message ?? err}`);
      meiliMissed = false;
    }

    // 2) Postgres
    if (admin && q) {
      const fields = [
        Prisma.sql`p.title`,
        Prisma.sql`p.description`,
        Prisma.sql`b.name`,
        Prisma.sql`k.name`,
        Prisma.sql`s."storeName"`,
      ];
      const terms = searchTerms(q).map((term) => {
        const escaped = term.toLowerCase()
          .replace(/[áéíóúüñ]/g, (letter) => 'aeiouun'['áéíóúüñ'.indexOf(letter)])
          .replace(/[\\%_]/g, '\\$&');
        const pattern = '%' + escaped + '%';
        const matches = fields.map(
          (field) => Prisma.sql`translate(lower(${field}), 'áéíóúüñ', 'aeiouun') LIKE ${pattern}`,
        );
        return Prisma.sql`(${Prisma.join(matches, ' OR ')})`;
      });
      const matches = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT p.id
        FROM "Product" p
        JOIN "Subcategory" b ON b.id = p."subcategoryId"
        JOIN "Category" k ON k.id = b."categoryId"
        JOIN "SellerProfile" s ON s.id = p."sellerId"
        WHERE p.status = 'ACTIVE' AND p."deletedAt" IS NULL
          AND ${Prisma.join(terms, ' AND ')}
      `);
      where.id = { in: matches.map(({ id }) => id) };
    } else if (q) {
      where.AND = textSearchWhere(q);
    }
    const prismaArgs: any = {
      where,
      ...this.listArgs(view),
      // Prisma exige un array para ordenar por más de un campo. El id
      // desempata para que la paginación por cursor sea estable.
      orderBy:
        sort === 'popular'
          ? [{ viewCount: 'desc' }, { id: 'desc' }]
          : [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: limit,
    };
    if (idCursor) {
      prismaArgs.cursor = { id: idCursor };
      prismaArgs.skip = 1; // Saltamos el propio cursor
    } else if (cursorOffset !== null) {
      prismaArgs.skip = cursorOffset; // venía scrolleando resultados de Meili
    } else if (query.page) {
      prismaArgs.skip = (query.page - 1) * limit;
    }

    if (blocks.length) {
      const { total, list } = await this.prisma.$transaction(async tx => {
        const total = await tx.product.count({ where });
        const list: any[] = [];
        let skip = idCursor ? 0 : prismaArgs.skip ?? 0;
        let cursor = idCursor;
        for (const { AND } of blocks) {
          const scope = { AND: [where, ...AND] };
          if (cursor && !(await tx.product.findFirst({ where: { ...scope, id: cursor }, select: { id: true } }))) continue;
          if (skip) {
            const size = await tx.product.count({ where: scope });
            if (skip >= size) { skip -= size; continue; }
          }
          list.push(...await tx.product.findMany({
            ...prismaArgs, where: scope, take: limit - list.length,
            cursor: cursor ? { id: cursor } : undefined, skip: cursor ? 1 : skip,
          }));
          cursor = undefined;
          skip = 0;
          if (list.length === limit) break;
        }
        return { total, list };
      }, { isolationLevel: 'RepeatableRead' });
      return { data: await this.toListItems(list, view), total, page, limit,
        nextCursor: list.length === limit ? list[list.length - 1].id : null, searchEngine: 'postgres' as const };
    }

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany(prismaArgs),
    ]);

    if (meiliMissed && rows.length > 0) {
      this.logger.warn(`Meili no encontró "${q}" pero Postgres sí (${total}): se revisa el índice`);
      this.searchIndex?.reportMiss();
    }

    const list = rows as any[];
    return {
      data: await this.toListItems(list, view),
      total,
      page,
      limit,
      nextCursor: list.length === limit ? list[list.length - 1].id : null,
      searchEngine: 'postgres' as const,
    };
  }

  private async searchMixedProducts(
    where: Prisma.ProductWhereInput, view: 'card' | 'full', page: number, limit: number,
    cursor?: string, userId?: string,
  ) {
    const match = cursor === undefined ? null : MIX_CURSOR.exec(cursor);
    const parsed = match?.[0] === cursor ? match : null;
    const seed = parsed?.[1] ?? rotationSeed();
    const offset = parsed ? Number(parsed[2]) : cursor === undefined ? (page - 1) * limit : 0;
    const key = `products:mix:v1:${JSON.stringify(where)}`;
    let pool = await this.cacheManager?.get<MixPool>(key).catch(() => undefined);
    if (!pool) {
      pool = { asOf: Date.now(), rows: await this.prisma.product.findMany({ where, select: MIX_CANDIDATES }) };
      await this.cacheManager?.set(key, pool, 60000).catch(() => undefined);
    }
    if (!pool.rows.length) {
      return { data: [], total: 0, page, limit, nextCursor: null, searchEngine: 'postgres' as const };
    }

    const { asOf, rows: candidates } = pool;
    const profile = userId ? await marketInterestProfile(this.prisma, this.redis, userId).catch(() => undefined) : undefined;
    const ordered = spreadBySeller(weightedShuffle(candidates, seed, row => {
      const age = row.publishedAt == null ? Infinity : (asOf - new Date(row.publishedAt).getTime()) / 86400000;
      const freshness = age <= 3 ? 3 : age <= 14 ? 2 : 1;
      const popularity = 1 + 0.5 * Math.min(1, Math.log1p(Math.max(0, row.viewCount)) / Math.log1p(1000));
      const interested = profile && (
        profile.subcategories.includes(row.subcategoryId) ||
        profile.categories.includes(row.subcategory.categoryId) ||
        (row.audience != null && profile.audiences.includes(row.audience))
      );
      return freshness * popularity * (interested ? 2 : 1);
    }));
    const ids = ordered.slice(offset, offset + limit).map(row => row.id);
    const rows = ids.length ? await this.prisma.product.findMany<Prisma.ProductFindManyArgs>({
      where: { ...where, id: { in: ids } },
      ...this.listArgs(view),
    }) : [];
    const byId = new Map(rows.map(row => [row.id, row]));
    const next = offset + limit;
    return {
      data: await this.toListItems(ids.map(id => byId.get(id)).filter(Boolean), view),
      total: candidates.length,
      page,
      limit,
      nextCursor: next < candidates.length && next <= 999999 ? `x:${seed}:${next}` : null,
      searchEngine: 'postgres' as const,
    };
  }

  /** select/include del listado según la vista. */
  private listArgs(view: 'card' | 'full') {
    if (view === 'card') return { select: productCardSelect() };
    return {
      include: {
        business: businessSelect,
        seller: { select: { id: true, storeName: true, logoUrl: true, city: true, kycStatus: true, followersCount: true } },
        subcategory: { include: { category: true } },
        offers: { where: activeOfferWhere(), take: 1 },
      },
    };
  }

  private async toListItems(rows: any[], view: 'card' | 'full') {
    if (view === 'card') return toProductCards(this.prisma, rows);
    const [ratings, blocked] = await Promise.all([loadSellerRatings(this.prisma, rows.map((r) => r.sellerId)), salesBlockedSellers(this.prisma)]);
    return rows.map((r) => {
      const { kycStatus, ...seller } = r.seller ?? {};
      return {
        ...stripInternalProductFields(r),
        ...availabilityOf(r, blocked),
        seller: { ...seller, ...(ratings.get(r.sellerId) ?? { averageRating: 0, totalReviews: 0 }), isVerified: kycStatus === 'APPROVED' },
      };
    });
  }

  async getProductById(id: string, admin = false) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: {
        business: businessSelect,
        seller: {
          select: { id: true, storeName: true, logoUrl: true, department: true, city: true, kycStatus: true, followersCount: true, ...whatsappSettingsSelect },
        },
        subcategory: {
          select: { ...PUBLIC_SUBCATEGORY_SELECT, category: { select: PUBLIC_CATEGORY_SELECT } },
        },
        offers: {
          where: activeOfferWhere(),
          take: 1,
        },
      },
    });

    if (product && !product.deletedAt && !admin) await assertPublicStoreVisible(this.prisma, product.sellerId);
    if (!product || (!admin && (product.status !== 'ACTIVE' || product.deletedAt !== null))) {
      throw new NotFoundException('Producto no encontrado o no disponible');
    }

    const [ratings, blocked] = await Promise.all([loadSellerRatings(this.prisma, [product.sellerId]), salesBlockedSellers(this.prisma)]);
    const rating = ratings.get(product.sellerId);
    const { kycStatus, user, showWhatsapp, ...seller } = product.seller;
    return {
      ...stripInternalProductFields(product),
      stockReserved: product.stockReserved,
      isReserved: product.stockAvailable === 0 && product.stockReserved > 0,
      // false si no hay stock o la tienda llegó al límite de ventas de su plan: no mostrar «Comprar ahora»
      ...availabilityOf(product, blocked),
      // Tallas que se pueden elegir (claves de measurements.sizes)
      sizes: productSizes(product),
      seller: {
        ...seller,
        hasWhatsapp: !!storeWhatsappPhone({ user, showWhatsapp }),
        averageRating: rating?.averageRating ?? 0,
        totalReviews: rating?.totalReviews ?? 0,
        isVerified: kycStatus === 'APPROVED',
      },
    };
  }

  async updateProduct(userId: string, productId: string, dto: UpdateProductDto) {
    const { seller, product } = await this.findOwnProduct(userId, productId);
    await assertStoreActive(this.prisma, seller.id);

    const { variants, ...fields } = dto;
    await assertProductPrices(this.prisma, [dto.price, ...(variants ?? []).map(({ price }) => price)]);

    // Revalidar medidas si cambian ellas o la subcategoría (cambian las medidas
    // exigidas). Además, un producto que las exige y no las tiene no se puede
    // editar sin agregarlas (las especificaciones de talla son obligatorias).
    const data: Prisma.ProductUncheckedUpdateInput = { ...fields, measurements: undefined };
    if (variants?.length) {
      data.variants = {
        create: variants.filter(({ id }) => !id).map(({ id: _id, ...variant }) => variant),
        update: variants.flatMap(({ id, ...variant }) => id ? [{ where: { id }, data: variant }] : []),
      };
    }
    const subcategory = await this.prisma.subcategory.findUnique({ where: { id: dto.subcategoryId ?? product.subcategoryId }, include: { category: true } });
    if (!subcategory || subcategory.deletedAt) throw new NotFoundException('Subcategoría no encontrada o inválida');
    const storeCategory = seller.storeCategoryId ? await this.prisma.category.findUnique({ where: { id: seller.storeCategoryId } }) : null;
    const required = (await isProductMeasurementsRequired(this.prisma)) && measurementsRequired({
      subcategoryFields: subcategory.measurementFields,
      productCategoryRequires: subcategory.category?.requiresMeasurements,
      storeCategoryRequires: storeCategory?.requiresMeasurements,
    });
    if (dto.measurements !== undefined || dto.subcategoryId || (required && product.measurements == null)) {
      const variants = await this.prisma.productVariant.findMany({ where: { productId }, select: { size: true } });
      const measurements = validateMeasurements(
        dto.measurements !== undefined ? dto.measurements : product.measurements,
        {
          required,
          fields: subcategory.measurementFields,
          sizes: variants.map((v) => v.size).filter((s): s is string => !!s),
        },
      );
      data.measurements = (measurements as Prisma.InputJsonObject | null) ?? Prisma.DbNull;
    }

    let updated;
    try {
      const update = (tx: Prisma.TransactionClient) => tx.product.update({
        where: { id: productId },
        data,
        include: { subcategory: true },
        omit: WITH_COST,
      });
      updated = dto.businessId ? await this.prisma.$transaction(async tx => {
        await checkBusiness(tx,seller.id,dto.businessId);
        return update(tx);
      }) : await update(this.prisma);
    } catch (error) {
      if (error.code === 'P2003') {
        throw new NotFoundException('Subcategoría no encontrada o inválida');
      }
      throw error;
    }

    this.syncToMeiliSearch(updated);
    await this.cacheManager.del(`/products/${productId}`);
    return withCostInfo(updated, (await resolveSellerTerms(this.prisma, seller.id)).commissionPercentage);
  }

  /** Producto propio no eliminado (o 404). */
  private async findOwnProduct(userId: string, productId: string) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId }, include: { plan: true } });
    if (!seller) throw new BadRequestException('Perfil de vendedor no encontrado');

    const product = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!product || product.sellerId !== seller.id || product.deletedAt) {
      throw new NotFoundException('Producto no encontrado o no te pertenece');
    }
    return { seller, product };
  }

  /** Productos del vendedor autenticado en cualquier estado (excepto eliminados). */
  async getMyProducts(userId: string, query: { status?: ProductStatus; page?: number; limit?: number }) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId }, include: { plan: true } });
    if (!seller) throw new BadRequestException('Perfil de vendedor no encontrado');

    const page = query.page || 1;
    const limit = query.limit || 20;
    const where: Prisma.ProductWhereInput = {
      sellerId: seller.id,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
    };
    const [total, data] = await this.prisma.$transaction([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          business: businessSelect,
          subcategory: { include: { category: true } },
          offers: { where: { status: 'ACTIVE' }, take: 1 },
        },
        omit: WITH_COST,
      }),
    ]);
    const commission = (await resolveSellerTerms(this.prisma, seller.id)).commissionPercentage;
    return { data: data.map((p) => withCostInfo(p, commission)), total, page, limit };
  }

  /**
   * Pausar o reactivar un producto propio. Reactivar exige las mismas
   * condiciones que publicar (KYC si se exige, cuenta bancaria si hay pagos habilitados, cupo del plan).
   * Un producto BANNED por la plataforma no lo puede reactivar el vendedor.
   */
  async updateProductStatus(userId: string, productId: string, status: 'ACTIVE' | 'PAUSED') {
    const { seller, product } = await this.findOwnProduct(userId, productId);
    if (status === 'ACTIVE') await assertStoreActive(this.prisma, seller.id);
    if (product.status === 'BANNED') {
      throw new BadRequestException('Este producto fue bloqueado por la plataforma y no se puede reactivar');
    }
    if (product.status === status) {
      return this.prisma.product.findUnique({ where: { id: productId }, include: { subcategory: true } });
    }

    let updated;
    if (status === 'ACTIVE') {
      if (seller.kycStatus !== 'APPROVED' && await isSellerIdentityRequired(this.prisma)) {
        throw new BadRequestException('Debes tener el KYC aprobado antes de publicar productos.');
      }
      if (isPaymentsEnabled() && !seller.accountNumber) {
        throw new BadRequestException('Debes configurar una cuenta bancaria antes de publicar productos.');
      }
      updated = await this.prisma.$transaction(async (tx) => {
        if (seller.plan.activeProductsLimit !== null) {
          const active = await tx.product.count({ where: { sellerId: seller.id, status: 'ACTIVE', deletedAt: null } });
          if (active >= seller.plan.activeProductsLimit) {
            throw new BadRequestException('Has alcanzado el límite de productos activos de tu plan actual');
          }
        }
        return tx.product.update({
          where: { id: productId },
          // publishedAt se fija solo la primera vez: pausar y reactivar no lo cambia
          data: { status: 'ACTIVE', ...(product.publishedAt ? {} : { publishedAt: new Date() }) },
          include: { subcategory: true },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      this.syncToMeiliSearch(updated);
    } else {
      updated = await this.prisma.product.update({ where: { id: productId }, data: { status: 'PAUSED' }, include: { subcategory: true } });
      this.removeFromMeiliSearch(productId);
    }

    await this.cacheManager.del(`/products/${productId}`);
    return updated;
  }

  /**
   * Moderación (admin): bajar (BANNED) o restituir (ACTIVE) una publicación.
   * - BANNED: sale del catálogo, del buscador, del carrito y de la home; el
   *   vendedor no lo puede reactivar. Las órdenes ya pagadas siguen su curso.
   * - ACTIVE: solo desde BANNED. Si la tienda hoy no cumple las condiciones
   *   para publicar (KYC si se exige, cuenta bancaria si hay pagos habilitados, cupo del plan) queda PAUSED y la
   *   tienda lo reactiva cuando pueda (no se salta las reglas del plan).
   * Se notifica a la tienda con el motivo; la auditoría HTTP guarda el cambio.
   */
  async adminSetStatus(productId: string, status: 'BANNED' | 'ACTIVE', reason: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { seller: { include: { plan: true } } },
    });
    if (!product || product.deletedAt) throw new NotFoundException('Producto no encontrado');
    const cleanReason = sanitizeText(reason, 500);

    let updated;
    let restoredAs: 'ACTIVE' | 'PAUSED' | null = null;
    if (status === 'BANNED') {
      if (product.status === 'BANNED') throw new BadRequestException('El producto ya está bajado');
      updated = await this.prisma.$transaction(async (tx) => {
        await tx.cartItem.deleteMany({ where: { productId } });
        return tx.product.update({ where: { id: productId }, data: { status: 'BANNED' }, include: { subcategory: true } });
      });
      this.removeFromMeiliSearch(productId);
    } else {
      if (product.status !== 'BANNED') throw new BadRequestException('Solo se puede restituir un producto bajado por la plataforma');
      const seller = product.seller;
      const identityOk = seller.kycStatus === 'APPROVED' || !(await isSellerIdentityRequired(this.prisma));
      const canPublish = identityOk && (!isPaymentsEnabled() || !!seller.accountNumber) && !seller.deletedAt;
      updated = await this.prisma.$transaction(async (tx) => {
        let next: 'ACTIVE' | 'PAUSED' = canPublish ? 'ACTIVE' : 'PAUSED';
        if (next === 'ACTIVE' && seller.plan?.activeProductsLimit != null) {
          const active = await tx.product.count({ where: { sellerId: seller.id, status: 'ACTIVE', deletedAt: null } });
          if (active >= seller.plan.activeProductsLimit) next = 'PAUSED';
        }
        restoredAs = next;
        return tx.product.update({
          where: { id: productId },
          data: { status: next, ...(next === 'ACTIVE' && !product.publishedAt ? { publishedAt: new Date() } : {}) },
          include: { subcategory: true },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      if (restoredAs === 'ACTIVE') this.syncToMeiliSearch(updated);
    }
    await this.cacheManager.del(`/products/${productId}`);

    const title = status === 'BANNED' ? 'Publicación dada de baja' : 'Publicación restituida';
    const message =
      status === 'BANNED'
        ? `Tu producto "${product.title}" fue dado de baja por la plataforma. Motivo: ${cleanReason}`
        : restoredAs === 'ACTIVE'
          ? `Tu producto "${product.title}" volvió a estar publicado. ${cleanReason}`
          : `Tu producto "${product.title}" fue restituido y quedó pausado: actívalo desde «Mis productos» cuando cumplas las condiciones para publicar. ${cleanReason}`;
    await this.notifyModeration(productId, product.seller.userId, title, message, `/products/${productId}`);
    return { ...updated, moderationReason: cleanReason };
  }

  async adminDeleteProduct(productId: string, reason: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { seller: { select: { userId: true } } },
    });
    if (!product || product.deletedAt) throw new NotFoundException('Producto no encontrado');
    const deleted = await this.removeProduct(product);
    const moderationReason = sanitizeText(reason, 500);
    await this.notifyModeration(
      productId,
      product.seller.userId,
      'Publicación eliminada',
      `Tu producto "${product.title}" fue eliminado por la plataforma. Motivo: ${moderationReason}`,
    );
    return { ...deleted, moderationReason };
  }

  private async notifyModeration(productId: string, userId: string, title: string, message: string, link?: string) {
    try {
      await this.notifications?.createNotification(userId, title, message, 'SYSTEM', link);
    } catch (err) {
      this.logger.error(`No se pudo notificar la moderación del producto ${productId}`, err as any);
    }
  }

  /**
   * Eliminación definitiva (soft delete): sale del catálogo y de "mis
   * productos", se cancelan sus ofertas y se borran sus imágenes. Para
   * ocultarlo de forma reversible usar PATCH /products/:id/status (PAUSED).
   */
  async deleteProduct(userId: string, productId: string) {
    const { product } = await this.findOwnProduct(userId, productId);
    return this.removeProduct(product);
  }

  private async removeProduct({ id: productId, imageUrls }: { id: string; imageUrls: string[] }) {
    const deleted = await this.prisma.$transaction(async (tx) => {
      const product = await tx.product.update({
        where: { id: productId, deletedAt: null },
        data: { status: 'PAUSED', deletedAt: new Date() },
        include: { subcategory: true },
      });
      await tx.offer.updateMany({ where: { productId, status: 'ACTIVE' }, data: { status: 'CANCELLED' } });
      await tx.cartItem.deleteMany({ where: { productId } });
      return product;
    }).catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Producto no encontrado');
      }
      throw error;
    });

    // Borrar imágenes para no dejar huérfanos (auditoría)
    this.removeFromMeiliSearch(productId);
    const cleanup = await Promise.allSettled([
      this.cacheManager.del(`/products/${productId}`),
      ...(imageUrls ?? []).map((url) => this.storageService.deleteFile(url)),
    ]);
    for (const result of cleanup) {
      if (result.status === 'rejected') this.logger.warn(`Falló la limpieza del producto ${productId}`, result.reason);
    }
    return deleted;
  }

  private removeFromMeiliSearch(productId: string) {
    this.searchIndex?.removeProduct(productId);
  }

  /** Alta/actualización en el índice (recarga el producto con sus relaciones). No lanza. */
  private syncToMeiliSearch(product: { id: string }) {
    this.searchIndex?.syncProduct(product.id);
  }

  /**
   * Reindexa la búsqueda desde Postgres (espera a que Meili termine) y limpia
   * la caché HTTP compartida (categorías, listados, portada, tiendas).
   * Con Meili deshabilitado solo limpia la caché.
   */
  async reindexAllProducts() {
    let indexed: number | null = null;
    let tookMs: number | null = null;
    if (this.searchIndex?.enabled) {
      try {
        ({ indexed, tookMs } = await this.searchIndex.reindexAll());
      } catch (err: any) {
        throw new BadRequestException(`No se pudo reindexar MeiliSearch: ${err?.message ?? err}`);
      }
    }
    let cacheCleared = true;
    try {
      await (this.cacheManager as any).clear?.();
    } catch {
      cacheCleared = false;
    }
    const status = this.searchIndex ? await this.searchIndex.status() : { enabled: false as const };
    return {
      message:
        indexed === null
          ? 'MeiliSearch no está habilitado: la búsqueda usa Postgres. Se limpió la caché del catálogo.'
          : `Se reindexaron ${indexed} productos en MeiliSearch`,
      searchEngine: indexed === null ? 'postgres' : 'meilisearch',
      indexed,
      tookMs,
      cacheCleared,
      index: status,
    };
  }

  /**
   * Actualiza la popularidad (viewCount) en Meilisearch tras el volcado de
   * vistas. Actualización parcial: solo id + viewCount.
   */
  async syncViewCounts(updates: { id: string; viewCount: number }[]) {
    await this.searchIndex?.updateViewCounts(updates);
  }
}

async function checkBusiness(tx: Prisma.TransactionClient, sellerId: string, id?: string | null) {
  if (id == null) return;
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "StoreBusiness" WHERE id = ${id} AND "sellerId" = ${sellerId} AND "deletedAt" IS NULL FOR SHARE`;
  if (!rows.length) throw new BadRequestException('El negocio no pertenece a tu tienda');
}
