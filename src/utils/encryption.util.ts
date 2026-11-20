import * as crypto from 'crypto';

const algorithm = 'aes-256-cbc';
let cachedKey: Buffer | null = null;

function getKey(): Buffer {
  if (cachedKey) return cachedKey;
  const secret = process.env.ENCRYPTION_SECRET;
  if (!secret) {
    throw new Error('ENCRYPTION_SECRET environment variable is missing. It is required for security.');
  }
  cachedKey = crypto.scryptSync(secret, 'salt', 32);
  return cachedKey;
}

/**
 * Encripta de forma determinista para poder buscar en BD.
 * OJO: Usar IV fijo es la única forma sencilla de hacer búsquedas exactas (WHERE kycCiNumber = ...).
 */
export function encryptDeterministic(text: string): string {
  if (!text) return text;
  const iv = Buffer.alloc(16, 0); // IV Fijo para garantizar output determinista
  const cipher = crypto.createCipheriv(algorithm, getKey(), iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  return encrypted;
}

export function decrypt(encryptedText: string): string {
  if (!encryptedText) return encryptedText;
  const iv = Buffer.alloc(16, 0);
  const decipher = crypto.createDecipheriv(algorithm, getKey(), iv);
  let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}
