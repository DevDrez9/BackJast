import { giftPayoutKey, parseGiftPayoutKey, splitGift } from './gift-split.util';
import { signLiveToken, signLivesBody, verifyLiveToken, verifyLivesSignature } from './lives-security.util';
import { interestTerms, rankLives } from './live-recommendations.util';

/** Lives 19-11: reparto de regalos, claves de pago, firmas y recomendaciones. */
describe('splitGift (reparto plataforma / tienda)', () => {
  it('monedas × valor; la plataforma su % y la tienda el resto, sumando exacto', () => {
    const s = splitGift(100, 0.1, 30);
    expect(s.amount.toNumber()).toBe(10);
    expect(s.platformAmount.toNumber()).toBe(3);
    expect(s.sellerAmount.toNumber()).toBe(7);
  });

  it('redondeo a centavos: la tienda absorbe la diferencia', () => {
    const s = splitGift(7, 0.1, 33.33); // 0.70 Bs → plataforma 0.23
    expect(s.amount.toNumber()).toBe(0.7);
    expect(s.platformAmount.toNumber()).toBe(0.23);
    expect(s.sellerAmount.toNumber()).toBe(0.47);
    expect(s.platformAmount.add(s.sellerAmount).toNumber()).toBe(0.7);
  });

  it('0% y 100% son válidos; fuera de rango o monedas inválidas fallan', () => {
    expect(splitGift(10, 0.1, 0).sellerAmount.toNumber()).toBe(1);
    expect(splitGift(10, 0.1, 100).sellerAmount.toNumber()).toBe(0);
    expect(() => splitGift(0, 0.1, 30)).toThrow();
    expect(() => splitGift(1.5, 0.1, 30)).toThrow();
    expect(() => splitGift(10, 0.1, 101)).toThrow();
  });
});

describe('giftPayoutKey (no se confunde con los pagos de ventas)', () => {
  it('intento 1 sin sufijo y siguientes con -r<n>', () => {
    expect(giftPayoutKey('abc', 1)).toBe('giftpayout-abc');
    expect(giftPayoutKey('abc', 3)).toBe('giftpayout-abc-r3');
    expect(parseGiftPayoutKey('giftpayout-abc-r3')).toEqual({ payoutId: 'abc', attempt: 3 });
    expect(parseGiftPayoutKey('payout-abc')).toBeNull();
  });
});

describe('firma servicio ↔ servicio y token de la app', () => {
  const secret = 's3cr3t';
  const now = 1_790_000_000_000;
  const ts = String(Math.floor(now / 1000));
  const body = JSON.stringify({ id: 'evt1', type: 'live.stats' });

  it('acepta la firma correcta y rechaza cuerpo cambiado, otra clave o reloj viejo', () => {
    const sig = signLivesBody(secret, ts, body);
    expect(verifyLivesSignature(secret, ts, body, sig, now)).toBe(true);
    expect(verifyLivesSignature(secret, ts, body + ' ', sig, now)).toBe(false);
    expect(verifyLivesSignature('otra', ts, body, sig, now)).toBe(false);
    expect(verifyLivesSignature(secret, ts, body, sig, now + 10 * 60_000)).toBe(false);
    expect(verifyLivesSignature(secret, ts, body, undefined, now)).toBe(false);
  });

  it('token HS256 verificable, con audiencia y vencimiento', () => {
    const claims = { sub: 'u1', liveId: 'l1', roomId: 'r1', role: 'VIEWER' as const, name: 'Ana', avatarUrl: null, canInteract: true, sellerId: 's1' };
    const { token, expiresAt } = signLiveToken(secret, claims, 600, now);
    expect(expiresAt.getTime()).toBe((Math.floor(now / 1000) + 600) * 1000);
    expect(verifyLiveToken(secret, token, now)?.liveId).toBe('l1');
    expect(verifyLiveToken('otra', token, now)).toBeNull();
    expect(verifyLiveToken(secret, token, now + 601_000)).toBeNull();
  });
});

describe('recomendación de lives', () => {
  const base = { tags: [] as string[], categoryId: null, productCategoryIds: [] as string[], productTitles: [] as string[], storeName: 'Tienda' };
  const lives = [
    { ...base, id: 'popular', title: 'Ofertas del día', viewerCount: 900 },
    { ...base, id: 'zapas', title: 'Zapatillas Nike originales', viewerCount: 5 },
    { ...base, id: 'ropa', title: 'Moda invierno', viewerCount: 20, productCategoryIds: ['cat-ropa'], productTitles: ['Polera oversize negra'] },
  ];

  it('normaliza búsquedas (acentos, plurales, palabras vacías)', () => {
    expect(interestTerms('Zapatillas Nike, polera de algodón')).toEqual(['zapatilla', 'nike', 'polera', 'algodon']);
  });

  it('pone primero lo que coincide con lo que busca, aunque tenga menos espectadores', () => {
    const r = rankLives(lives, { terms: interestTerms('zapatillas'), categories: new Map() }, 3);
    expect(r[0].id).toBe('zapas');
    expect(r[0].matched).toBe(true);
    expect(r.find((x) => x.id === 'popular')!.matched).toBe(false);
  });

  it('usa las categorías de favoritos / compras y los títulos del catálogo', () => {
    expect(rankLives(lives, { terms: [], categories: new Map([['cat-ropa', 2]]) }, 3)[0].id).toBe('ropa');
    expect(rankLives(lives, { terms: interestTerms('polera'), categories: new Map() }, 3)[0].id).toBe('ropa');
  });

  it('sin señales: los más vistos', () => {
    const r = rankLives(lives, { terms: [], categories: new Map() }, 2);
    expect(r.map((x) => x.id)).toEqual(['popular', 'ropa']);
    expect(r.every((x) => !x.matched)).toBe(true);
  });
});
