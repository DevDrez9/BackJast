/**
 * Recomendación de lives «parecidos a lo que busca» (19-11-2026). Regla simple
 * y explicable, sin modelo: cada live suma puntos por coincidir con las
 * búsquedas recientes del usuario (que manda la app), con las categorías de
 * sus favoritos y compras, y un poco por popularidad (espectadores).
 */
export interface LiveForScore {
  id: string;
  sellerId?: string;
  startedAt?: Date | null;
  scheduledAt?: Date | null;
  title: string;
  tags: string[];
  categoryId: string | null;
  viewerCount: number;
  storeName: string;
  productTitles: string[];
  productCategoryIds: string[];
}

export interface InterestSignals {
  /** Palabras de las búsquedas recientes (ya normalizadas) */
  terms: string[];
  /** Categorías de favoritos / compras del usuario, con su peso (veces) */
  categories: Map<string, number>;
  searches?: { terms: string[]; categoryId: string | null; createdAt: string }[];
  following?: string[];
  reminders?: string[];
  affinity?: string[];
}

const STOP = new Set(['de', 'la', 'el', 'los', 'las', 'para', 'con', 'en', 'y', 'o', 'un', 'una', 'del', 'por', 'al']);

export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "zapatillas nike, Polera oversize" → ['zapatillas','nike','polera','oversize'] (sin repetir, máx. 30). */
export function interestTerms(raw: string | null | undefined): string[] {
  const out = new Set<string>();
  for (const part of (raw ?? '').split(',')) {
    for (const w of normalizeText(part).split(' ')) {
      if (w.length < 3 || STOP.has(w)) continue;
      out.add(w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w); // plural simple
      if (out.size >= 30) return [...out];
    }
  }
  return [...out];
}

export const RECO_WEIGHTS = {
  titleOrTags: 3, products: 2, store: 1, searchedCategory: 2, purchaseOrFavorite: 2,
  categoryCap: 3, following: 8, reminder: 10, affinity: 2, popularity: 0.5,
  fresh: 1, soon: 1, halfLifeDays: 7, searchWindowDays: 30,
} as const;

const DAY = 86_400_000;
const MINUTE = 60_000;
const W = RECO_WEIGHTS;
export const RECO_REASONS = {
  following: 'Tienda que sigues',
  reminder: 'Te recordamos este live',
  popular: 'Popular ahora',
  fresh: 'Recién empezó',
  // Motivo que manda la app al abrir un live desde el feed general (sin recomendación).
  feed: 'En vivo ahora',
} as const;

export function searchDecay(ageDays: number) {
  return ageDays < 0 || ageDays > W.searchWindowDays ? 0 : 0.5 ** (ageDays / W.halfLifeDays);
}

function evaluate(live: LiveForScore, signals: InterestSignals, section: 'live' | 'upcoming', now: Date) {
  const title = normalizeText([live.title, ...live.tags].join(' '));
  const store = normalizeText(live.storeName);
  const products = normalizeText(live.productTitles.join(' '));
  const cats = new Set([live.categoryId, ...live.productCategoryIds]);
  const terms = new Map(signals.terms.map((term) => [term, 1]));
  let personal = 0;
  for (const search of signals.searches ?? []) {
    const decay = searchDecay((now.getTime() - Date.parse(search.createdAt)) / DAY);
    if (search.categoryId && cats.has(search.categoryId)) personal += decay * W.searchedCategory;
    for (const term of search.terms) terms.set(term, Math.max(terms.get(term) ?? 0, decay));
  }
  let bestTerm = '';
  let bestWeight = 0;
  for (const [term, decay] of terms) {
    const weight = decay * (
      Number(title.includes(term)) * W.titleOrTags +
      Number(products.includes(term)) * W.products +
      Number(store.includes(term)) * W.store
    );
    personal += weight;
    if (weight > bestWeight) {
      bestTerm = term;
      bestWeight = weight;
    }
  }
  for (const cat of cats) {
    if (cat) personal += Math.min(W.categoryCap, signals.categories.get(cat) ?? 0) * W.purchaseOrFavorite;
  }
  const following = !!live.sellerId && !!signals.following?.includes(live.sellerId);
  const reminded = !!signals.reminders?.includes(live.id);
  if (following) personal += W.following;
  if (reminded) personal += W.reminder;
  if (live.sellerId && signals.affinity?.includes(live.sellerId)) personal += W.affinity;
  const elapsed = now.getTime() - (live.startedAt?.getTime() ?? 0);
  const until = (live.scheduledAt?.getTime() ?? 0) - now.getTime();
  const fresh = section === 'live' && elapsed >= 0 && elapsed < 15 * MINUTE;
  const soon = section === 'upcoming' && until >= 0 && until < 120 * MINUTE;
  const popularity = section === 'live' ? Math.log10(1 + Math.max(0, live.viewerCount)) * W.popularity : 0;
  const reason = reminded ? RECO_REASONS.reminder : following ? RECO_REASONS.following
    : bestTerm ? `Porque buscaste "${bestTerm}"` : fresh ? RECO_REASONS.fresh : RECO_REASONS.popular;
  return { score: personal + popularity + Number(fresh) * W.fresh + Number(soon) * W.soon, popularity, fresh, matched: personal > 0, reason };
}


export function scoreLive(live: LiveForScore, signals: InterestSignals, section: 'live' | 'upcoming' = 'live', now = new Date()) {
  return evaluate(live, signals, section, now).score;
}

export function rankLives<T extends LiveForScore>(lives: T[], signals: InterestSignals, limit: number, section: 'live' | 'upcoming' = 'live', now = new Date()) {
  const pending = lives.map((live) => ({ ...live, ...evaluate(live, signals, section, now) }));
  pending.sort((a, b) => Number(b.matched) - Number(a.matched) ||
    (section === 'live' && !a.matched && !b.matched ? b.popularity - a.popularity || Number(b.fresh) - Number(a.fresh) : b.score - a.score) ||
    (section === 'upcoming' ? (a.scheduledAt?.getTime() ?? 0) - (b.scheduledAt?.getTime() ?? 0) : 0) ||
    a.id.localeCompare(b.id));
  const result: typeof pending = [];
  while (pending.length && result.length < limit) {
    const tail = result.slice(-2);
    const index = result.length >= 10 || tail.length < 2 ? 0 : pending.findIndex((candidate) =>
      !tail.every((item) => candidate.sellerId && item.sellerId === candidate.sellerId) &&
      !tail.every((item) => candidate.categoryId && item.categoryId === candidate.categoryId));
    if (index < 0) break;
    const [next] = pending.splice(index, 1);
    if (!next.matched && pending[0]?.matched) {
      // Si no queda una coincidencia diversa, se pasa al siguiente grupo.
      const firstUnmatched = pending.findIndex((item) => !item.matched);
      pending.splice(0, firstUnmatched < 0 ? pending.length : firstUnmatched);
    }
    result.push(next);
  }
  return result;
}
