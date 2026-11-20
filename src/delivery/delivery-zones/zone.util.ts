import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Zonas de reparto que escribe el admin (barrios/sectores con color).
 * Funciones sin inyección para usarlas desde direcciones, tiendas, checkout,
 * ruteo y etiquetas.
 */

/** Lo que se muestra de una zona (front, etiqueta, rutas, inventario). */
export const ZONE_VIEW_SELECT = { id: true, name: true, code: true, color: true, city: true, department: true } satisfies Prisma.DeliveryZoneSelect;
export type ZoneView = Prisma.DeliveryZoneGetPayload<{ select: typeof ZONE_VIEW_SELECT }>;

export const MSG_ZONE_NOT_FOUND = 'Zona de reparto no encontrada o inactiva';
export const MSG_ZONE_COLOR_FORMAT = 'El color debe tener el formato #RRGGBB';

const HEX = /^#?([0-9a-fA-F]{6})$/;

/** "#aabbcc" / "aabbcc" → "#AABBCC". Lanza 400 si no es un color válido. */
export function normalizeColor(value: string): string {
  const m = HEX.exec((value ?? '').trim());
  if (!m) throw new BadRequestException(MSG_ZONE_COLOR_FORMAT);
  return `#${m[1].toUpperCase()}`;
}

/** Luminancia relativa (WCAG) de un color #RRGGBB. */
export function luminance(color: string): number {
  const hex = normalizeColor(color).slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Color del texto que se lee mejor sobre el color de la zona (negro o blanco). */
export function contrastText(color: string): '#000000' | '#FFFFFF' {
  const l = luminance(color);
  // Contraste contra negro vs. contra blanco
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#000000' : '#FFFFFF';
}

/** Código corto en mayúsculas, sin tildes ni espacios (p. ej. "Sopocachi" → "SOP" si lo escribe el admin). */
export function normalizeZoneCode(code: string): string {
  const clean = (code ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (clean.length < 1 || clean.length > 6) throw new BadRequestException('El código de la zona debe tener de 1 a 6 letras o números');
  return clean;
}

type ZoneDb = { deliveryZone: { findUnique: (args: any) => Promise<any> } };

/** Zona activa por id (para direcciones y tiendas). Lanza 400 si no existe o está inactiva. */
export async function loadActiveZone(db: ZoneDb, zoneId: string) {
  const zone = await db.deliveryZone.findUnique({ where: { id: zoneId } });
  if (!zone || !zone.isActive) throw new BadRequestException(MSG_ZONE_NOT_FOUND);
  return zone as Prisma.DeliveryZoneGetPayload<{}>;
}
