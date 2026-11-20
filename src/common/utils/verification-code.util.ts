import { createHmac, randomInt, timingSafeEqual } from 'crypto';

/**
 * Códigos de verificación de 6 dígitos (cambio de correo/celular, restablecer
 * contraseña). En la base solo se guarda un HMAC del código atado al id del
 * registro y a su uso (`scope`), así un hash de un flujo no sirve en otro.
 */
export const VERIFICATION_CODE_REGEX = /^\d{6}$/;

export function generateVerificationCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

function codeSecret(): string {
  return process.env.VERIFICATION_CODE_SECRET || process.env.JWT_SECRET || 'dev-only-verification-secret';
}

export function hashVerificationCode(scope: string, recordId: string, code: string): string {
  return createHmac('sha256', codeSecret()).update(`${scope}:${recordId}:${code}`).digest('hex');
}

/** Compara en tiempo constante. */
export function verificationCodeMatches(scope: string, recordId: string, code: string, storedHash: string): boolean {
  if (!VERIFICATION_CODE_REGEX.test(code ?? '')) return false;
  const a = Buffer.from(hashVerificationCode(scope, recordId, code), 'hex');
  const b = Buffer.from(storedHash ?? '', 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
