import { BadRequestException } from '@nestjs/common';
import { BolivianDepartment } from '@prisma/client';
import { isDeliveryEnabled } from '../config/delivery-enabled.guard';
import { canonicalCity, zoneKey } from './zones';

/**
 * Cobertura del lanzamiento (19-11-2026): delivery a domicilio y prioritario
 * solo en las ciudades con depósito (La Paz–El Alto, Cochabamba, Santa Cruz).
 * Las tiendas solo pueden estar ahí. En las demás ciudades solo se compra:
 * el envío llega a la oficina de la transportadora asociada y el comprador lo
 * recoge (Shipment.carrierPickup).
 *
 * La lista sale de los depósitos activos: abrir un depósito en otra ciudad la
 * habilita sin cambiar código.
 */
type Db = { warehouse: { findMany: (a: any) => Promise<Array<{ zone: string; city: string }>> } };

let cache: { at: number; areas: Map<string, string> } | null = null;
const TTL_MS = 60_000;

export function resetCoverageCache() {
  cache = null;
}

/** área (zoneKey) → nombre de la ciudad, de los depósitos activos. */
export async function servedAreas(db: Db): Promise<Map<string, string>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.areas;
  const rows = await db.warehouse.findMany({ where: { isActive: true }, select: { zone: true, city: true } });
  const areas = new Map<string, string>();
  for (const r of rows) if (!areas.has(r.zone)) areas.set(r.zone, canonicalCity(r.city));
  cache = { at: Date.now(), areas };
  return areas;
}

export async function isServedArea(db: Db, department: BolivianDepartment | null | undefined, city: string | null | undefined): Promise<boolean> {
  if (!department || !city) return false;
  return (await servedAreas(db)).has(zoneKey(department, city));
}

/** «La Paz, Cochabamba y Santa Cruz de la Sierra» */
export function citiesLabel(names: string[]): string {
  const list = [...new Set(names)];
  if (list.length <= 1) return list[0] ?? '';
  return `${list.slice(0, -1).join(', ')} y ${list[list.length - 1]}`;
}

export async function sellerAreaMessage(db: Db): Promise<string> {
  const names = [...(await servedAreas(db)).values()];
  return names.length
    ? `Por ahora las tiendas solo pueden estar en ${citiesLabel(names)}, donde hay delivery. En las demás ciudades solo se puede comprar.`
    : 'Todavía no hay ciudades con delivery: no se pueden abrir tiendas.';
}

/** 400 si la tienda (o el producto) queda fuera de las ciudades con delivery. */
export async function assertSellerArea(db: Db, department: BolivianDepartment | null | undefined, city: string | null | undefined) {
  // Sin delivery propio (DELIVERY_ENABLED apagado) se vende desde toda Bolivia.
  if (!isDeliveryEnabled()) return;
  if (await isServedArea(db, department, city)) return;
  throw new BadRequestException(await sellerAreaMessage(db));
}
