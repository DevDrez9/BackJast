import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/**
 * Códigos QR cifrados y autenticados (AES-256-GCM) para los traspasos de
 * paquetes. Formato: `JP1.<kid>.<base64url(iv | ciphertext | tag)>`.
 *
 * - El `kid` permite rotar la clave: QR_ENCRYPTION_KEYS="k2:<clave>,k1:<clave vieja>"
 *   y QR_ENCRYPTION_KID=k2 (la primera se usa para cifrar si no hay KID).
 *   Cada clave: 32 bytes en base64 o hex, o cualquier texto (se deriva con SHA-256).
 * - Sin configuración se deriva una clave de ENCRYPTION_SECRET (solo desarrollo).
 *
 * El cifrado NO alcanza solo: quien escanea debe ser el actor esperado y el
 * envío debe estar en el estado correcto (lo valida HandoffService).
 */
export const QR_PREFIX = 'JP1';

/** Etiqueta del paquete (impresa por la tienda): identifica la orden. */
export interface PackageLabelPayload {
  t: 'PKG';
  o: string; // orderId
  s: string; // shipmentId
  v: number; // labelVersion (al reimprimir, la etiqueta anterior deja de valer)
}

/** QR dinámico del comprador para recibir: un solo uso, vence en minutos. */
export interface DeliveryQrPayload {
  t: 'DLV';
  s: string; // shipmentId
  j: string; // jti (se guarda su hash en HandoffToken)
  e: number; // vencimiento (epoch ms)
}

export type HandoffPayload = PackageLabelPayload | DeliveryQrPayload;

export class InvalidQrError extends Error {}

function toKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, 'hex');
  try {
    const b = Buffer.from(trimmed, 'base64');
    if (b.length === 32) return b;
  } catch {
    /* no es base64 */
  }
  return createHash('sha256').update(trimmed).digest();
}

interface Keyring {
  current: string;
  keys: Map<string, Buffer>;
}

let cached: { source: string; ring: Keyring } | null = null;

export function loadKeyring(env: NodeJS.ProcessEnv = process.env): Keyring {
  const source = `${env.QR_ENCRYPTION_KEYS ?? ''}|${env.QR_ENCRYPTION_KEY ?? ''}|${env.QR_ENCRYPTION_KID ?? ''}|${env.ENCRYPTION_SECRET ?? ''}`;
  if (cached && cached.source === source) return cached.ring;
  const keys = new Map<string, Buffer>();
  let current = env.QR_ENCRYPTION_KID ?? '';
  if (env.QR_ENCRYPTION_KEYS) {
    for (const part of env.QR_ENCRYPTION_KEYS.split(',')) {
      const idx = part.indexOf(':');
      if (idx <= 0) continue;
      const kid = part.slice(0, idx).trim();
      keys.set(kid, toKey(part.slice(idx + 1)));
      if (!current) current = kid;
    }
  }
  if (env.QR_ENCRYPTION_KEY && !keys.has('k1')) {
    keys.set('k1', toKey(env.QR_ENCRYPTION_KEY));
    if (!current) current = 'k1';
  }
  if (!keys.size) {
    keys.set('k0', createHash('sha256').update(`qr:${env.ENCRYPTION_SECRET ?? 'dev-only-secret'}`).digest());
    current = 'k0';
  }
  if (!keys.has(current)) current = [...keys.keys()][0];
  const ring = { current, keys };
  cached = { source, ring };
  return ring;
}

const b64url = (b: Buffer) => b.toString('base64url');

export function encodeHandoff(payload: HandoffPayload, ring = loadKeyring()): string {
  const key = ring.keys.get(ring.current)!;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${QR_PREFIX}.${ring.current}`));
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${QR_PREFIX}.${ring.current}.${b64url(Buffer.concat([iv, ct, tag]))}`;
}

export function decodeHandoff(code: string, ring = loadKeyring()): HandoffPayload {
  const parts = (code ?? '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== QR_PREFIX) throw new InvalidQrError('Código QR no reconocido');
  const key = ring.keys.get(parts[1]);
  if (!key) throw new InvalidQrError('Código QR no reconocido');
  let raw: Buffer;
  try {
    raw = Buffer.from(parts[2], 'base64url');
  } catch {
    throw new InvalidQrError('Código QR dañado');
  }
  if (raw.length < 12 + 16 + 2) throw new InvalidQrError('Código QR dañado');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const ct = raw.subarray(12, raw.length - 16);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`${QR_PREFIX}.${parts[1]}`));
    decipher.setAuthTag(tag);
    const json = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    const payload = JSON.parse(json);
    if (payload?.t !== 'PKG' && payload?.t !== 'DLV') throw new Error('tipo');
    return payload as HandoffPayload;
  } catch {
    throw new InvalidQrError('Código QR inválido o alterado');
  }
}

/** Hash del jti que se guarda en la base (el jti en claro solo vive en el QR). */
export function hashJti(jti: string): string {
  return createHash('sha256').update(`jti:${jti}`).digest('hex');
}
