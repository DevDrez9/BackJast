import { PrismaClient } from '@prisma/client';

/**
 * Colores de zona bien distintos (BT9 del 05-11: en La Paz quedaban Ciudad
 * Satélite y Centro en rojo, La Ceja y Sopocachi en azul, etc. y en la vista
 * semanal de turnos y en las rutas no se distinguían). Material 600.
 */
export const ZONE_PALETTE = [
  '#E53935', '#1E88E5', '#43A047', '#FB8C00', '#8E24AA', '#00ACC1', '#6D4C41', '#3949AB',
  '#C0CA33', '#D81B60', '#00897B', '#FDD835', '#5E35B1', '#F4511E', '#546E7A', '#7CB342',
];

/** Primer color de la paleta que no usa ninguna otra zona del área. */
export function freeZoneColor(used: Iterable<string>): string {
  const taken = new Set([...used].map((c) => c.toUpperCase()));
  return ZONE_PALETTE.find((c) => !taken.has(c.toUpperCase())) ?? ZONE_PALETTE[taken.size % ZONE_PALETTE.length];
}

/**
 * Deja un color distinto por zona dentro de cada ciudad: la primera zona
 * (por orden y antigüedad) conserva su color y las repetidas toman uno libre.
 * Idempotente. Devuelve cuántas zonas cambiaron.
 */
export async function dedupeZoneColors(prisma: PrismaClient): Promise<number> {
  const zones = await prisma.deliveryZone.findMany({ orderBy: [{ area: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, area: true, name: true, color: true } });
  const byArea = new Map<string, typeof zones>();
  for (const z of zones) byArea.set(z.area, [...(byArea.get(z.area) ?? []), z]);
  let changed = 0;
  for (const list of byArea.values()) {
    const used = new Set<string>();
    for (const z of list) {
      const c = (z.color ?? '').toUpperCase();
      if (c && !used.has(c)) {
        used.add(c);
        continue;
      }
      const color = freeZoneColor(used);
      used.add(color.toUpperCase());
      await prisma.deliveryZone.update({ where: { id: z.id }, data: { color } });
      changed++;
    }
  }
  return changed;
}
