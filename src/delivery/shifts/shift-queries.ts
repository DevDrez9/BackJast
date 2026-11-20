import { DeliveryStatus, DeliveryType, Prisma, RiderType, ShiftType } from '@prisma/client';
import { boliviaClock } from '../warehouses/route-window.util';
import { isShiftOn } from './shift-time.util';

type ShiftDb = {
  deliveryShift: { findMany: (args: Prisma.DeliveryShiftFindManyArgs) => Promise<any[]> };
  shipment: { findMany: (args: Prisma.ShipmentFindManyArgs) => Promise<any[]> };
};

/** Estados en los que una moto está ocupada con un prioritario. */
export const BUSY_PRIORITY_STATUSES: DeliveryStatus[] = [DeliveryStatus.ASSIGNED, DeliveryStatus.PICKED_UP, DeliveryStatus.IN_TRANSIT];

/**
 * Un prioritario «en curso» sin movimiento (asignación, recojo, salida o
 * llegada) desde hace más de estas horas ya no deja a la moto ocupada: es un
 * envío olvidado (falta el PIN, el repartidor no cerró la entrega…) y lo ve el
 * admin (aviso «Prioritario sin movimiento»). BT1 del 05-11: Carlos quedó
 * «ocupado» por un envío de ayer y el nuevo prioritario esperó sin moto.
 */
export const PRIORITY_BUSY_MAX_HOURS = Number(process.env.PRIORITY_BUSY_MAX_HOURS) || 3;

/** Filtro de los prioritarios que hoy ocupan a una moto (con actividad reciente). */
export function busyPriorityWhere(riderIds: string[], now = new Date()): Prisma.ShipmentWhereInput {
  const since = new Date(now.getTime() - PRIORITY_BUSY_MAX_HOURS * 60 * 60 * 1000);
  return {
    deliveryType: DeliveryType.PRIORITY,
    status: { in: BUSY_PRIORITY_STATUSES },
    pickupDeliveryId: { in: riderIds },
    OR: [{ assignedAt: { gte: since } }, { pickedUpAt: { gte: since } }, { dispatchedAt: { gte: since } }, { arrivedAt: { gte: since } }],
  };
}

/** Motos (DeliveryProfile.id) que están ocupadas con un prioritario reciente. */
export async function busyPriorityRiders(db: Pick<ShiftDb, 'shipment'>, riderIds: string[], now = new Date()): Promise<Set<string>> {
  if (!riderIds.length) return new Set();
  const rows = await db.shipment.findMany({ where: busyPriorityWhere(riderIds, now), select: { pickupDeliveryId: true } });
  return new Set(rows.map((r: { pickupDeliveryId: string | null }) => r.pickupDeliveryId).filter((id): id is string => !!id));
}

/**
 * Turnos de un tipo en curso AHORA en un área. Con `zoneId`, solo los que
 * cubren esa zona (un turno sin zona cubre toda la ciudad); sin `zoneId`,
 * cualquiera del área. Con `withRiders` trae los
 * repartidores asignados.
 */
export async function shiftsOnNow(db: Pick<ShiftDb, 'deliveryShift'>, type: ShiftType, area: string, zoneId?: string | null, now = new Date(), withRiders = false) {
  const clock = boliviaClock(now);
  const rows = await db.deliveryShift.findMany({
    where: {
      type,
      area,
      isActive: true,
      deletedAt: null,
      weekdays: { has: clock.weekday },
      ...(zoneId ? { OR: [{ zoneId: null }, { zoneId }] } : {}),
    },
    ...(withRiders ? { include: { riders: { include: { deliveryProfile: true } } } } : {}),
  });
  return rows.filter((s) => isShiftOn(s, now, clock));
}

export interface PriorityRider {
  id: string;
  userId: string;
}

/** Motos prioritarias en turno ahora en un área (y zona), separadas por estado. */
export interface PriorityAvailability {
  /** Hay al menos un turno PRIORITY en curso que cubre la zona */
  shifts: number;
  /** Motos activas y verificadas en esos turnos */
  onShift: number;
  /** De esas, las que no tienen un prioritario en curso */
  free: PriorityRider[];
  /** Ocupadas con un prioritario reciente */
  busy: number;
  /** Asignadas al turno pero inactivas, sin verificar o borradas (no reciben trabajo) */
  unavailable: number;
}

export async function priorityAvailability(db: ShiftDb, area: string, zoneId?: string | null, now = new Date()): Promise<PriorityAvailability> {
  const shifts = await shiftsOnNow(db, ShiftType.PRIORITY, area, zoneId, now, true);
  const riders = new Map<string, PriorityRider>();
  const unavailable = new Set<string>();
  for (const s of shifts) {
    for (const r of ((s as any).riders ?? []) as { deliveryProfile: any }[]) {
      const p = r.deliveryProfile;
      if (!p) continue;
      const ok = p.isActive && p.isVerified && !p.deletedAt && (p.riderType == null || p.riderType === RiderType.PRIORITY);
      if (ok) riders.set(p.id, { id: p.id, userId: p.userId });
      else unavailable.add(p.id);
    }
  }
  const busy = await busyPriorityRiders(db, [...riders.keys()], now);
  const free = [...riders.values()].filter((r) => !busy.has(r.id));
  return { shifts: shifts.length, onShift: riders.size, free, busy: riders.size - free.length, unavailable: unavailable.size };
}

/** ¿Hay motos de delivery prioritario en turno ahora en esa ciudad (y zona)? (estén libres u ocupadas) */
export async function hasPriorityShiftOn(db: ShiftDb, area: string, zoneId?: string | null, now = new Date()): Promise<boolean> {
  return (await priorityAvailability(db, area, zoneId, now)).onShift > 0;
}
