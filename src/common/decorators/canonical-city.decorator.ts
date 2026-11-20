import { Transform } from 'class-transformer';
import { canonicalCity } from '../../delivery/zones';

/**
 * Normaliza el nombre de ciudad al validar el DTO ("sta cruz" → "Santa Cruz",
 * "  el alto " → "El Alto"). Así direcciones, tiendas, productos y
 * repartidores guardan el mismo nombre y las zonas de reparto coinciden.
 */
export const CanonicalCity = () => Transform(({ value }) => (typeof value === 'string' ? canonicalCity(value) : value));
