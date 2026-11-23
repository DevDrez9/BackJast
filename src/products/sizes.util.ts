import { BadRequestException } from '@nestjs/common';

/**
 * Tallas que se pueden comprar de un producto: las claves de
 * `measurements.sizes` (ver MeasurementsValidator). El stock es único por
 * producto (no se lleva por talla); la talla solo indica qué prenda preparar.
 */
export function productSizes(product: { measurements?: unknown }): string[] {
  const m = product.measurements as { sizes?: Record<string, unknown> } | null | undefined;
  if (!m || typeof m !== 'object' || !m.sizes || typeof m.sizes !== 'object') return [];
  return Object.keys(m.sizes);
}

/**
 * Valida la talla elegida y la devuelve normalizada (con la misma escritura que
 * la clave guardada en el producto). Lanza 400 si falta, sobra o no existe.
 */
export function resolveSize(
  product: { title: string; measurements?: unknown },
  size?: string | null,
  { concise = false } = {},
): string | null {
  const sizes = productSizes(product);
  const wanted = (size ?? '').trim();
  if (!sizes.length) {
    if (wanted) throw new BadRequestException(`"${product.title}" no se vende por talla`);
    return null;
  }
  if (!wanted) throw new BadRequestException(concise ? 'Elige una talla' : `Elige una talla para "${product.title}" (${sizes.join(', ')})`);
  const match = sizes.find((s) => s.toLowerCase() === wanted.toLowerCase());
  if (!match) throw new BadRequestException(concise ? `La talla ${wanted} no existe para este producto` : `La talla ${wanted} no existe para "${product.title}" (${sizes.join(', ')})`);
  return match;
}
