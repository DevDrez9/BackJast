/**
 * Nombre visible de una persona. Si el usuario no indicó uno (registro o
 * PATCH /users/me) se deriva de la parte local del correo:
 * `daniela.rojas@gmail.com` → «Daniela Rojas».
 */
export function displayNameFromEmail(email: string | null | undefined): string {
  const local = (email ?? '').split('@')[0] ?? '';
  // Cuentas eliminadas: deleted_<timestamp>_<email original>
  const clean = local.replace(/^deleted_\d+_/, '');
  const words = clean
    .replace(/[0-9]+/g, ' ')
    .split(/[._\-+\s]+/)
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, 4);
  if (!words.length) return 'Usuario';
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ').slice(0, 60);
}

/** Normaliza el nombre que manda el usuario (espacios, longitud). */
export function normalizeDisplayName(name: string | null | undefined): string | null {
  const v = (name ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return v.length >= 2 ? v : null;
}

/** displayName guardado o, si falta, el derivado del correo. */
export function resolveDisplayName(user: { displayName?: string | null; email?: string | null } | null | undefined): string {
  return normalizeDisplayName(user?.displayName) ?? displayNameFromEmail(user?.email);
}
