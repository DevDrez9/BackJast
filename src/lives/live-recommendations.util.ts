/**
 * Recomendación de lives «parecidos a lo que busca» (19-11-2026). Regla simple
 * y explicable, sin modelo: cada live suma puntos por coincidir con las
 * búsquedas recientes del usuario (que manda la app), con las categorías de
 * sus favoritos y compras, y un poco por popularidad (espectadores).
 */
export interface LiveForScore {
  id: string;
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

const has = (text: string, term: string) => text.includes(term);

export function scoreLive(live: LiveForScore, signals: InterestSignals): number {
  let score = 0;
  const title = normalizeText(live.title);
  const tags = live.tags.map(normalizeText).join(' ');
  const store = normalizeText(live.storeName);
  const products = live.productTitles.map(normalizeText).join(' | ');
  for (const t of signals.terms) {
    if (has(title, t) || has(tags, t)) score += 3;
    if (has(products, t)) score += 2;
    if (has(store, t)) score += 1;
  }
  const cats = new Set([live.categoryId, ...live.productCategoryIds].filter(Boolean) as string[]);
  for (const c of cats) score += Math.min(3, signals.categories.get(c) ?? 0) * 2;
  // Popularidad: desempate suave (log para que un live enorme no tape todo)
  return score + Math.log10(1 + Math.max(0, live.viewerCount)) * 0.5;
}

export function rankLives<T extends LiveForScore>(lives: T[], signals: InterestSignals, limit: number): (T & { score: number; matched: boolean })[] {
  const personal = signals.terms.length > 0 || signals.categories.size > 0;
  return lives
    .map((l) => {
      const score = scoreLive(l, signals);
      const popularity = Math.log10(1 + Math.max(0, l.viewerCount)) * 0.5;
      return { ...l, score, matched: personal && score - popularity > 0 };
    })
    .sort((a, b) => Number(b.matched) - Number(a.matched) || b.score - a.score || b.viewerCount - a.viewerCount)
    .slice(0, limit);
}
