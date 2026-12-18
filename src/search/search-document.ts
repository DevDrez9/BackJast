/**
 * Documento de un producto en el índice de búsqueda (MeiliSearch) y la
 * configuración del índice. Lo usan la app (MeiliSearchService) y los seeds,
 * así ambos indexan exactamente lo mismo.
 *
 * IMPORTANTE: el índice se crea SIEMPRE con `primaryKey: 'id'`. El documento
 * tiene varios campos que terminan en "id" (categoryId, subcategoryId,
 * sellerId) y MeiliSearch no puede inferir la clave primaria en ese caso: si
 * el índice no la tiene declarada, todas las altas fallan en silencio y la
 * búsqueda devuelve 0 resultados (fallo B1 del 23-10-2026).
 */
export const PRODUCTS_INDEX = 'products';
export const PRODUCTS_PRIMARY_KEY = 'id';

export const PRODUCTS_INDEX_SETTINGS = {
  // Orden = prioridad de relevancia
  searchableAttributes: ['title', 'subcategoryName', 'categoryName', 'storeName', 'description'],
  filterableAttributes: ['audience', 'department', 'city', 'categoryId', 'subcategoryId', 'sellerId'],
  sortableAttributes: ['publishedAt', 'viewCount', 'price'],
  // Lo que devuelve Meili: solo el id (los datos se leen de Postgres)
  displayedAttributes: ['id'],
} as const;

/** Relaciones que hay que cargar para armar el documento. */
export const SEARCH_DOCUMENT_INCLUDE = {
  subcategory: { select: { categoryId: true, name: true, category: { select: { name: true } } } },
  seller: { select: { storeName: true } },
} as const;

export type SearchableProduct = {
  audience?: string | null;
  id: string;
  title: string;
  description: string;
  price: unknown;
  department: string;
  city: string;
  subcategoryId: string;
  sellerId: string;
  publishedAt: Date | string | null;
  viewCount: number | null;
  subcategory?: { categoryId: string; name?: string | null; category?: { name: string } | null } | null;
  seller?: { storeName: string } | null;
};

export type ProductSearchDocument = {
  audience: string | null;
  id: string;
  title: string;
  description: string;
  price: number;
  department: string;
  city: string;
  categoryId: string | null;
  categoryName: string | null;
  subcategoryId: string;
  subcategoryName: string | null;
  sellerId: string;
  storeName: string | null;
  publishedAt: number;
  viewCount: number;
};

export function toSearchDocument(p: SearchableProduct): ProductSearchDocument {
  return {
    audience: p.audience ?? null,
    id: p.id,
    title: p.title,
    description: p.description,
    price: Number(p.price),
    department: p.department,
    city: p.city,
    categoryId: p.subcategory?.categoryId ?? null,
    categoryName: p.subcategory?.category?.name ?? null,
    subcategoryId: p.subcategoryId,
    subcategoryName: p.subcategory?.name ?? null,
    sellerId: p.sellerId,
    storeName: p.seller?.storeName ?? null,
    publishedAt: p.publishedAt ? new Date(p.publishedAt).getTime() : 0,
    viewCount: p.viewCount ?? 0,
  };
}

/** Escapa un valor para un filtro de MeiliSearch (`campo = "valor"`). */
export function meiliQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
