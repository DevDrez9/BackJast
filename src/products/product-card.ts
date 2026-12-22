import { Prisma } from '@prisma/client';
import { productSizes } from './sizes.util';
import { availabilityOf, salesBlockedSellers, SalesBlock } from '../plans/sales-limit.util';

export const businessSelect = { select: { id:true, name:true, color:true, icon:true, logoUrl:true } } as const;

/**
 * Tarjeta de producto para LISTADOS (GET /products, GET /stores/:id/catalog,
 * GET /users/me/favorites): solo lo que muestra una tarjeta. La descripción,
 * las medidas por talla y todas las fotos van solo en GET /products/:id.
 * (Fallos B3 y B4 del 23-10-2026: el listado pesaba 60–70 KB por página y no
 * traía la calificación de la tienda.)
 */

/** Oferta vigente: ACTIVE y sin vencer (el cron las pasa a EXPIRED cada minuto). */
export function activeOfferWhere(now = new Date()): Prisma.OfferWhereInput {
  return { status: 'ACTIVE', OR: [{ endsAt: null }, { endsAt: { gte: now } }] };
}

export function productCardSelect(now = new Date()) {
  return {
    business: businessSelect,
    id: true,
    audience: true,
    title: true,
    price: true,
    imageUrls: true,
    city: true,
    department: true,
    publishedAt: true,
    viewCount: true,
    stockAvailable: true,
    status: true,
    // Solo para calcular hasSizes (no sale en la respuesta)
    measurements: true,
    sellerId: true,
    subcategoryId: true,
    subcategory: { select: { categoryId: true } },
    seller: { select: { id: true, storeName: true, logoUrl: true, followersCount: true, kycStatus: true } },
    offers: {
      where: activeOfferWhere(now),
      take: 1,
      select: { id: true, discountType: true, discountValue: true, endsAt: true },
    },
  } satisfies Prisma.ProductSelect;
}

export type ProductCardRow = Prisma.ProductGetPayload<{ select: ReturnType<typeof productCardSelect> }>;

export type SellerRating = { averageRating: number; totalReviews: number };

/** Promedio y total de reseñas visibles de varias tiendas en UNA consulta. */
export async function loadSellerRatings(
  prisma: { review: { groupBy: (...args: any[]) => any } },
  sellerIds: string[],
): Promise<Map<string, SellerRating>> {
  const ids = [...new Set(sellerIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const rows: Array<{ sellerId: string; _avg: { rating: number | null }; _count: { _all: number } }> = await prisma.review.groupBy({
    by: ['sellerId'],
    where: { sellerId: { in: ids }, deletedAt: null },
    _avg: { rating: true },
    _count: { _all: true },
  });
  return new Map(
    rows.map((r) => [r.sellerId, { averageRating: roundRating(r._avg.rating), totalReviews: r._count._all }]),
  );
}

export function roundRating(avg: number | null | undefined): number {
  return avg == null ? 0 : Math.round(avg * 100) / 100;
}

/**
 * Precio con la oferta aplicada (misma fórmula que el checkout:
 * OffersService.computeEffectivePrice + redondeo a 2 decimales).
 */
export function discountedPrice(price: Prisma.Decimal.Value, offer: { discountType: string; discountValue: Prisma.Decimal.Value }): Prisma.Decimal {
  const base = Number(price);
  const value = Number(offer.discountValue);
  const final = offer.discountType === 'PERCENTAGE' ? Math.max(base - base * (value / 100), 1) : Math.max(base - value, 1);
  return new Prisma.Decimal(final).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function toProductCard(
  p: ProductCardRow,
  ratings: Map<string, SellerRating>,
  opts: { includeStatus?: boolean } = {},
  blocked: Map<string, SalesBlock> = new Map(),
) {
  const offer = p.offers?.[0];
  const rating = ratings.get(p.sellerId);
  return {
    business: p.business ?? null,
    id: p.id,
    audience: p.audience ?? null,
    title: p.title,
    price: p.price,
    imageUrl: p.imageUrls?.[0] ?? null,
    city: p.city,
    department: p.department,
    publishedAt: p.publishedAt,
    viewCount: p.viewCount,
    stockAvailable: p.stockAvailable,
    // false si no hay stock o la tienda llegó al límite de ventas de su plan (BN1)
    ...availabilityOf(p, blocked),
    hasSizes: productSizes(p).length > 0,
    offer: offer
      ? {
          id: offer.id,
          discountType: offer.discountType,
          discountValue: offer.discountValue,
          discountPrice: discountedPrice(p.price, offer),
          endsAt: offer.endsAt,
        }
      : null,
    seller: {
      id: p.seller?.id ?? p.sellerId,
      storeName: p.seller?.storeName ?? null,
      followersCount: p.seller?.followersCount,
      logoUrl: p.seller?.logoUrl ?? null,
      averageRating: rating?.averageRating ?? 0,
      totalReviews: rating?.totalReviews ?? 0,
      isVerified: p.seller?.kycStatus === 'APPROVED',
    },
    categoryId: p.subcategory?.categoryId ?? null,
    subcategoryId: p.subcategoryId,
    ...(opts.includeStatus ? { status: p.status } : {}),
  };
}

export type ProductCard = ReturnType<typeof toProductCard>;

/** Convierte filas a tarjetas cargando las calificaciones de sus tiendas. */
export async function toProductCards(
  prisma: { review: { groupBy: (...args: any[]) => any } },
  rows: ProductCardRow[],
  opts: { includeStatus?: boolean } = {},
): Promise<ProductCard[]> {
  if (rows.length === 0) return [];
  const [ratings, blocked] = await Promise.all([loadSellerRatings(prisma, rows.map((r) => r.sellerId)), salesBlockedSellers(prisma)]);
  return rows.map((r) => toProductCard(r, ratings, opts, blocked));
}

/** Quita campos internos de un producto completo antes de responder en público. */
export function stripInternalProductFields<T extends Record<string, any>>(p: T): Omit<T, 'deletedAt' | 'costPrice'> {
  const { deletedAt: _d, costPrice: _c, ...rest } = p;
  return rest;
}
