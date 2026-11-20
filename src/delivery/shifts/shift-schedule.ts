import { Prisma, ShiftType } from '@prisma/client';
import {
  MIN_RECEPTION_OVERLAP_MINUTES,
  ReceptionWindow,
  boliviaClock,
  boliviaInstant,
  formatHHmm,
  overlapMinutes,
  parseHHmm,
} from '../warehouses/route-window.util';
import { SHIFT_GENERATION_LEAD_MINUTES } from './shift-time.util';

/**
 * Fechas estimadas del envío ESTÁNDAR con los turnos reales (BT5 del 05-11:
 * un pedido listo a las 17:54, cuando ya habían terminado los recojos del día,
 * decía «sale a reparto hoy» porque se calculaba con el horario fijo del depósito).
 *
 * - Recojo: el primer turno PICKUP de la zona de la tienda (o de toda la
 *   ciudad) cuyas rutas todavía se van a generar (se generan una vez por día,
 *   SHIFT_GENERATION_LEAD_MINUTES antes del inicio).
 * - Entrega: el primer turno DELIVERY de la zona del comprador que se genera
 *   después de que termina ese recojo (interciudad: después de los días de
 *   viaje) y que coincide con su horario de recepción.
 * Sin turnos cargados para la ciudad devuelve null y se usa el horario del depósito.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKAHEAD_DAYS = 14;

export interface ShiftScheduleRow {
  id: string;
  type: ShiftType;
  zoneId: string | null;
  weekdays: number[];
  startTime: string;
  endTime: string;
  lastGeneratedOn: Date | null;
}

export interface ShiftSlot {
  shiftId: string;
  /** Día (@db.Date de Bolivia) */
  date: Date;
  startAt: Date;
  endAt: Date;
  startTime: string;
  endTime: string;
}

/** Primer turno (de las filas dadas) que todavía toma lo que esté listo en `after`. */
export function nextShiftSlot(
  rows: ShiftScheduleRow[],
  zoneId: string | null | undefined,
  after: Date,
  reception: ReceptionWindow | null = null,
  leadMinutes = SHIFT_GENERATION_LEAD_MINUTES,
): ShiftSlot | null {
  const covering = rows.filter((r) => !r.zoneId || !zoneId || r.zoneId === zoneId);
  if (!covering.length) return null;
  const today = boliviaClock(after).date;
  let best: ShiftSlot | null = null;
  for (let i = 0; i < LOOKAHEAD_DAYS && !best; i++) {
    const day = new Date(today.getTime() + i * DAY_MS);
    const js = day.getUTCDay();
    const weekday = js === 0 ? 7 : js;
    for (const r of covering) {
      if (!r.weekdays.includes(weekday)) continue;
      const startAt = boliviaInstant(day, r.startTime);
      const endAt = boliviaInstant(day, r.endTime);
      const generatesAt = startAt.getTime() - Math.max(0, leadMinutes) * 60_000;
      const generatedToday = !!r.lastGeneratedOn && r.lastGeneratedOn.getTime() >= day.getTime();
      // Se generan sus rutas después de `after`, o hoy todavía no se generaron y el turno sigue (el cron lo hace en el próximo minuto)
      const takesIt = generatesAt > after.getTime() || (i === 0 && !generatedToday && after.getTime() < endAt.getTime() && after.getTime() >= generatesAt);
      if (!takesIt) continue;
      if (reception) {
        const span = parseHHmm(r.endTime) - parseHHmm(r.startTime);
        if (overlapMinutes({ from: r.startTime, to: r.endTime }, reception) < Math.min(MIN_RECEPTION_OVERLAP_MINUTES, span)) continue;
      }
      if (!best || startAt.getTime() < best.startAt.getTime()) best = { shiftId: r.id, date: day, startAt, endAt, startTime: r.startTime, endTime: r.endTime };
    }
  }
  return best;
}

export interface ShiftEstimate {
  pickup: ShiftSlot;
  delivery: ShiftSlot;
  /** Local: día en que sale a reparto. Interciudad: día en que se recoge y sale del depósito de origen. */
  dispatchDate: Date;
  deliveryDate: Date;
  /** Franja de la entrega: el turno recortado al horario de recepción */
  deliveryWindow: ReceptionWindow;
}

export function estimateFromShifts(
  pickupRows: ShiftScheduleRow[],
  deliveryRows: ShiftScheduleRow[],
  p: { pickupZoneId?: string | null; dropoffZoneId?: string | null; reception?: ReceptionWindow | null; isIntercity?: boolean; estimatedDays?: number },
  readyAt: Date,
): ShiftEstimate | null {
  const pickup = nextShiftSlot(pickupRows, p.pickupZoneId, readyAt);
  if (!pickup) return null;
  const atDestination = p.isIntercity ? new Date(pickup.endAt.getTime() + Math.max(1, p.estimatedDays ?? 1) * DAY_MS) : pickup.endAt;
  const delivery = nextShiftSlot(deliveryRows, p.dropoffZoneId, atDestination, p.reception ?? null);
  if (!delivery) return null;
  const r = p.reception ?? null;
  const deliveryWindow = r
    ? { from: formatHHmm(Math.max(parseHHmm(delivery.startTime), parseHHmm(r.from))), to: formatHHmm(Math.min(parseHHmm(delivery.endTime), parseHHmm(r.to))) }
    : { from: delivery.startTime, to: delivery.endTime };
  return { pickup, delivery, dispatchDate: p.isIntercity ? pickup.date : delivery.date, deliveryDate: delivery.date, deliveryWindow };
}

type ScheduleDb = { deliveryShift: { findMany: (args: Prisma.DeliveryShiftFindManyArgs) => Promise<any[]> } };

const ROW_SELECT = { id: true, type: true, zoneId: true, weekdays: true, startTime: true, endTime: true, lastGeneratedOn: true } satisfies Prisma.DeliveryShiftSelect;

/** Carga los turnos y estima. null = la ciudad no tiene turnos de recojo / entrega (se usa el horario del depósito). */
export async function estimateByShifts(
  db: ScheduleDb,
  p: {
    originArea: string;
    destArea: string;
    pickupZoneId?: string | null;
    dropoffZoneId?: string | null;
    reception?: ReceptionWindow | null;
    isIntercity?: boolean;
    estimatedDays?: number;
  },
  readyAt = new Date(),
): Promise<ShiftEstimate | null> {
  const rows: ShiftScheduleRow[] = await db.deliveryShift.findMany({
    where: {
      isActive: true,
      deletedAt: null,
      OR: [
        { type: ShiftType.PICKUP, area: p.originArea },
        { type: ShiftType.DELIVERY, area: p.destArea },
      ],
    },
    select: { ...ROW_SELECT, area: true },
  });
  const pickupRows = rows.filter((r: any) => r.type === ShiftType.PICKUP && r.area === p.originArea);
  const deliveryRows = rows.filter((r: any) => r.type === ShiftType.DELIVERY && r.area === p.destArea);
  if (!pickupRows.length || !deliveryRows.length) return null;
  return estimateFromShifts(pickupRows, deliveryRows, p, readyAt);
}
