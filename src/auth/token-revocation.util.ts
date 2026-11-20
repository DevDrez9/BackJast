/**
 * Revocación de sesiones sin lista negra: `User.tokensValidAfter` marca desde
 * cuándo valen los JWT. Un token cuyo `iat` (segundos) es anterior queda
 * revocado. Se redondea al segundo para que el token nuevo que se emite en el
 * mismo instante (mismo segundo) siga siendo válido.
 */
export function revocationInstant(now: Date = new Date()): Date {
  return new Date(Math.floor(now.getTime() / 1000) * 1000);
}

export function isTokenRevoked(iat: unknown, tokensValidAfter: Date | string | number | null | undefined): boolean {
  if (tokensValidAfter === null || tokensValidAfter === undefined) return false;
  const after = new Date(tokensValidAfter).getTime();
  if (isNaN(after)) return false;
  if (typeof iat !== 'number') return true;
  return iat * 1000 < after;
}
