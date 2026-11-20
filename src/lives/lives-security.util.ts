import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Seguridad entre el back y el microservicio de lives (19-11-2026).
 *
 * 1. Servicio ↔ servicio (HTTP, en los dos sentidos): firma HMAC-SHA256 con
 *    LIVES_SERVICE_SECRET sobre `<timestamp>.<cuerpo crudo>`, en las cabeceras
 *    `X-Lives-Timestamp` (segundos Unix) y `X-Lives-Signature` (hex). Se
 *    rechaza si el reloj difiere más de LIVES_SIGNATURE_TOLERANCE_SEC (300 s).
 * 2. App → microservicio (WebSocket / media): token JWT HS256 de vida corta
 *    firmado con LIVES_TOKEN_SECRET que emite el back (POST /lives/:id/join o
 *    /lives/:id/start). El microservicio solo lo verifica: no tiene usuarios.
 */
export const LIVES_TS_HEADER = 'x-lives-timestamp';
export const LIVES_SIG_HEADER = 'x-lives-signature';
export const LIVES_TOKEN_ISSUER = 'back-market';
export const LIVES_TOKEN_AUDIENCE = 'lives';

export function signLivesBody(secret: string, timestamp: number | string, body: string | Buffer): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');
}

export function verifyLivesSignature(
  secret: string,
  timestamp: string | undefined,
  body: string | Buffer | undefined,
  signature: string | undefined,
  now = Date.now(),
  toleranceSec = Number(process.env.LIVES_SIGNATURE_TOLERANCE_SEC) || 300,
): boolean {
  if (!secret || !timestamp || !signature || body === undefined) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > toleranceSec) return false;
  const expected = Buffer.from(signLivesBody(secret, timestamp, body), 'hex');
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const b64url = (v: Buffer | string) => Buffer.from(v).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

export type LiveTokenRole = 'PUBLISHER' | 'VIEWER';

export interface LiveTokenClaims {
  /** userId del back (null = espectador sin sesión: solo mira, no comenta ni da like) */
  sub: string | null;
  liveId: string;
  roomId: string;
  role: LiveTokenRole;
  name: string;
  avatarUrl: string | null;
  /** Puede comentar / dar like (requiere sesión y no estar bloqueado) */
  canInteract: boolean;
  sellerId: string;
}

/** JWT HS256 sin dependencias (el microservicio lo valida con cualquier librería JWT). */
export function signLiveToken(secret: string, claims: LiveTokenClaims, ttlSec: number, now = Date.now()): { token: string; expiresAt: Date } {
  const iat = Math.floor(now / 1000);
  const exp = iat + Math.max(60, ttlSec);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ ...claims, iss: LIVES_TOKEN_ISSUER, aud: LIVES_TOKEN_AUDIENCE, iat, exp }));
  const sig = b64url(createHmac('sha256', secret).update(`${header}.${payload}`).digest());
  return { token: `${header}.${payload}.${sig}`, expiresAt: new Date(exp * 1000) };
}

/** Verificación (la usan los tests y sirve de referencia para el microservicio). */
export function verifyLiveToken(secret: string, token: string, now = Date.now()): (LiveTokenClaims & { exp: number; iat: number }) | null {
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) return null;
  const expected = b64url(createHmac('sha256', secret).update(`${h}.${p}`).digest());
  if (expected.length !== s.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(s))) return null;
  try {
    const claims = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    if (claims.aud !== LIVES_TOKEN_AUDIENCE || claims.iss !== LIVES_TOKEN_ISSUER) return null;
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= now) return null;
    return claims;
  } catch {
    return null;
  }
}
