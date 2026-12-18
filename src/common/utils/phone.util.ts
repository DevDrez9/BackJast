/**
 * Celulares. Las cuentas guardan el celular en E.164 (+591XXXXXXXX), que es
 * el usuario del login. La gente lo escribe de muchas formas ("7000 0002",
 * "591-70000002", "+591 7000-0002"), así que se normaliza ANTES de validar.
 */

/** Quita espacios, guiones, puntos y paréntesis. No toca el `+` inicial. */
export function cleanPhone(raw: string): string {
  return raw.trim().replace(/[\s\-().]/g, '');
}

/**
 * Celular de cuenta → E.164 boliviano cuando se puede deducir:
 * "70000002" → "+59170000002", "59170000002" → "+59170000002",
 * "0059170000002" → "+59170000002". Otros formatos internacionales con `+`
 * se dejan como vienen (los valida @IsAccountPhone).
 */
export function normalizePhone(raw: string): string {
  let s = cleanPhone(raw);
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (/^\d{8}$/.test(s)) return `+591${s}`;
  if (/^591\d{8}$/.test(s)) return `+${s}`;
  return s;
}

/**
 * Formas en que un mismo celular puede estar guardado (las cuentas de
 * repartidores y encargados antiguas se guardaron sin +591).
 */
export function phoneLookupVariants(raw: string): string[] {
  const e164 = normalizePhone(raw);
  const local = e164.startsWith('+591') ? e164.slice(4) : null;
  return [...new Set([e164, cleanPhone(raw), ...(local ? [local, `591${local}`] : [])])];
}

/**
 * Dígitos para buscar un celular por texto ("70000002", "+591 7000-0002",
 * "0002"): sin prefijo 591 si viene el número completo.
 */
export function phoneSearchDigits(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 4) return null;
  if (/^(00)?591\d{8}$/.test(digits)) return digits.slice(-8);
  return digits;
}
