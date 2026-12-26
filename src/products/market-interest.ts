import { Prisma, ProductAudience } from '@prisma/client';
import { RedisService } from '../common/redis/redis.service';
import { PrismaService } from '../prisma/prisma.service';
import { meiliQuote } from '../search/search-document';

type Label = { id: string; name: string };
type Category = Label & { subcategories: Label[] };
type Signal = { categoryId?: string | null; subcategoryId?: string | null; audience?: ProductAudience | null };
type Interests = { categories: string[]; subcategories: string[]; audiences: ProductAudience[] };

function tokens(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/)
    .filter(word => word.length > 2).map(word => word.replace(/s$/, ''));
}

export function infer(text: string, catalog: Category[]): Interests {
  const words = new Set(tokens(text));
  const matches = ({ name }: Label) => {
    const parts = tokens(name);
    return parts.length > 0 && parts.every(word => words.has(word));
  };
  const audiences: ProductAudience[] = [];
  if (['nino', 'nina', 'bebe', 'infantil'].some(w => words.has(w))) audiences.push('KIDS');
  if (['mujer', 'mujere', 'dama', 'senora', 'nina'].some(w => words.has(w))) audiences.push('WOMEN');
  if (['hombre', 'caballero', 'varon', 'varone'].some(w => words.has(w))) audiences.push('MEN');
  if (words.has('unisex')) audiences.push('UNISEX');
  return {
    categories: catalog.filter(matches).map(c => c.id),
    subcategories: catalog.flatMap(c => c.subcategories.filter(matches).map(s => s.id)),
    audiences,
  };
}

export function interestProfile(signals: { signal: Signal; weight: number }[]): Interests {
  function best<K extends keyof Signal>(key: K, limit: number) {
    const scores = new Map<NonNullable<Signal[K]>, number>();
    for (const { signal, weight } of signals) {
      const id = signal[key];
      if (id) scores.set(id, (scores.get(id) ?? 0) + weight);
    }
    return [...scores].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, limit).map(([id]) => id);
  }
  return { categories: best('categoryId', 3), subcategories: best('subcategoryId', 5), audiences: best('audience', 1) };
}

async function loadMarketInterest(db: PrismaService, redis: RedisService | undefined, userId: string, q?: string) {
  const key = 'market:signals:' + userId;
  let profile = await redis?.getJson<Interests>(key);
  const catalog = q || !profile ? await db.category.findMany({
    where: { deletedAt: null }, select: { id: true, name: true, subcategories: { where: { deletedAt: null }, select: { id: true, name: true } } },
  }) : [];
  if (!profile) {
    const recent = (days: number) => ({ gte: new Date(Date.now() - days * 86400000) });
    const select = { product: { select: { audience: true, subcategoryId: true, subcategory: { select: { categoryId: true } } } } } as const;
    const [queries, favorites, orders, follows] = await Promise.all([
      db.searchQuery.findMany({ where: { userId, createdAt: recent(30) }, select: { categoryId: true, query: true, subcategoryId: true, audience: true } }),
      db.favorite.findMany({ where: { userId, createdAt: recent(90) }, select }),
      db.orderTicket.findMany({ where: { buyer: { userId }, deletedAt: null, createdAt: recent(90),
        paymentStatus: { in: ['HELD_IN_ESCROW', 'RELEASED_TO_SELLER', 'PROCESSING_PAYOUT'] } }, select }),
      db.storeFollow.findMany({ where: { userId, seller: { deletedAt: null } },
        select: { seller: { select: { storeSubcategoryId: true, categoryLinks: { select: { categoryId: true } } } } } }),
    ]);
    const signals: { signal: Signal; weight: number }[] = [];
    for (const { query, categoryId, subcategoryId, audience } of queries) {
      signals.push({ signal: { subcategoryId, audience }, weight: 2 });
      const hint = infer(query, catalog);
      if (categoryId) signals.push({ signal: { categoryId }, weight: 2 });
      for (const id of hint.categories) signals.push({ signal: { categoryId: id }, weight: 1 });
      for (const subcategoryId of hint.subcategories) signals.push({ signal: { subcategoryId }, weight: 2 });
      for (const audience of hint.audiences) signals.push({ signal: { audience }, weight: 2 });
    }
    for (const [rows, weight] of [[favorites, 3], [orders, 6]] as const) {
      for (const { product } of rows) signals.push({ signal: { ...product, categoryId: product.subcategory.categoryId }, weight });
    }
    for (const { seller } of follows) {
      signals.push({ signal: { subcategoryId: seller.storeSubcategoryId }, weight: 2 });
      for (const signal of seller.categoryLinks) signals.push({ signal, weight: 2 });
    }
    profile = interestProfile(signals);
    await redis?.setJson(key, profile, 300);
  }
  return { profile, hint: q ? infer(q, catalog) : undefined };
}

export async function marketInterestProfile(db: PrismaService, redis: RedisService | undefined, userId: string) {
  return (await loadMarketInterest(db, redis, userId)).profile;
}

export async function marketInterest(db: PrismaService, redis: RedisService | undefined, userId: string, q?: string) {
  const { profile, hint } = await loadMarketInterest(db, redis, userId, q);
  return priorities(profile, hint);
}

// Cada bloque excluye los anteriores. Los productos sin público permanecen en el catálogo.
export function priorities(profile: Interests, hint?: Interests) {
  const groups: { yes: Prisma.ProductWhereInput; no: Prisma.ProductWhereInput; filter: string }[] = [];
  function add(field: 'categoryId' | 'subcategoryId' | 'audience', ids: string[]) {
    if (!ids.length) return;
    const yes = field === 'categoryId' ? { subcategory: { categoryId: { in: ids } } }
      : field === 'audience' ? { audience: { in: ids as ProductAudience[] } } : { subcategoryId: { in: ids } };
    const no = field === 'audience' ? { OR: [{ audience: null }, { NOT: yes }] } : { NOT: yes };
    groups.push({ yes, no, filter: field + ' IN [' + ids.map(meiliQuote).join(',') + ']' });
  }
  const target = hint ?? profile;
  if (hint) add('audience', hint.audiences);
  if (profile.audiences.length && !hint?.audiences.length) add('audience', [...new Set([...profile.audiences, 'UNISEX'])]);
  add('subcategoryId', target.subcategories);
  add('categoryId', target.categories);
  return groups.map((group, index) => ({
    AND: [...groups.slice(0, index).map(g => g.no), group.yes],
    filters: [...groups.slice(0, index).map(g => 'NOT (' + g.filter + ')'), group.filter],
  })).concat(groups.length ? [{ AND: groups.map(g => g.no), filters: groups.map(g => 'NOT (' + g.filter + ')') }] : []);
}

export type Blocks = ReturnType<typeof priorities>;

export async function orderedHits(blocks: Blocks, offset: number, limit: number,
  search: (extra: string[], skip: number, take: number) => Promise<{ ids: string[]; total: number } | null>) {
  if (!blocks.length) return search([], offset, limit);
  const ids: string[] = [];
  let total = 0;
  for (const { filters } of blocks) {
    const hits = await search(filters, offset, Math.max(1, limit - ids.length));
    if (!hits) return null;
    total += hits.total;
    offset = Math.max(0, offset - hits.total);
    if (ids.length < limit) ids.push(...hits.ids);
  }
  return { ids: [...new Set(ids)].slice(0, limit), total };
}
