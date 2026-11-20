import { BoliviaClock, boliviaClock, boliviaInstant, isoDay, parseHHmm } from '../warehouses/route-window.util';

/**
 * Horario de un turno (hora de Bolivia). Funciones puras: las usan el cron de
 * los turnos, el despachador de prioritarios, la cotización y el panel.
 */
export interface ShiftTimes {
  /** 1 = lunes … 7 = domingo */
  weekdays: number[];
  /** "HH:mm" */
  startTime: string;
  /** "HH:mm" (mayor que startTime: los turnos no cruzan la medianoche) */
  endTime: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Minutos antes del inicio en que se generan las rutas del turno (para que el repartidor las vea al llegar). */
export const SHIFT_GENERATION_LEAD_MINUTES = Number(process.env.SHIFT_GENERATION_LEAD_MINUTES ?? 15);

/** ¿El turno está en curso ahora? */
export function isShiftOn(s: ShiftTimes, now = new Date(), clock: BoliviaClock = boliviaClock(now)): boolean {
  if (!s.weekdays.includes(clock.weekday)) return false;
  return clock.minutes >= parseHHmm(s.startTime) && clock.minutes < parseHHmm(s.endTime);
}

/** ¿Toca generar las rutas del turno? (desde LEAD minutos antes del inicio hasta el fin, el día que corresponde) */
export function inGenerationWindow(s: ShiftTimes, now = new Date(), leadMinutes = SHIFT_GENERATION_LEAD_MINUTES): boolean {
  const c = boliviaClock(now);
  if (!s.weekdays.includes(c.weekday)) return false;
  return c.minutes >= parseHHmm(s.startTime) - Math.max(0, leadMinutes) && c.minutes < parseHHmm(s.endTime);
}

/** Inicio y fin del turno en un día (@db.Date de Bolivia). */
export function shiftBounds(s: ShiftTimes, day: Date): { startAt: Date; endAt: Date } {
  return { startAt: boliviaInstant(day, s.startTime), endAt: boliviaInstant(day, s.endTime) };
}

/** Próximas veces que se da el turno en los siguientes `days` días (incluye hoy si todavía no terminó). */
export function upcomingOccurrences(s: ShiftTimes, now = new Date(), days = 7): { date: string; startAt: Date; endAt: Date }[] {
  const today = boliviaClock(now).date;
  const out: { date: string; startAt: Date; endAt: Date }[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(today.getTime() + i * DAY_MS);
    const js = d.getUTCDay();
    if (!s.weekdays.includes(js === 0 ? 7 : js)) continue;
    const b = shiftBounds(s, d);
    if (b.endAt.getTime() <= now.getTime()) continue;
    out.push({ date: isoDay(d), ...b });
  }
  return out;
}

/** Normaliza y valida el horario. Devuelve el mensaje de error o null. */
export function shiftTimesError(s: ShiftTimes): string | null {
  if (!Array.isArray(s.weekdays) || !s.weekdays.length) return 'Elige al menos un día de la semana';
  if (s.weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) return 'Los días van de 1 (lunes) a 7 (domingo)';
  let start: number;
  let end: number;
  try {
    start = parseHHmm(s.startTime);
    end = parseHHmm(s.endTime);
  } catch {
    return 'Hora inválida: usa el formato HH:mm';
  }
  if (end <= start) return 'La hora de fin debe ser posterior a la de inicio (los turnos no cruzan la medianoche)';
  if (end - start < 30) return 'Un turno dura al menos 30 minutos';
  return null;
}

export function normalizeWeekdays(days: number[]): number[] {
  return [...new Set(days)].sort((a, b) => a - b);
}

/** ¿Se superponen dos turnos? (algún día en común y horas que se cruzan) */
export function shiftsOverlap(a: ShiftTimes, b: ShiftTimes): boolean {
  if (!a.weekdays.some((d) => b.weekdays.includes(d))) return false;
  return parseHHmm(a.startTime) < parseHHmm(b.endTime) && parseHHmm(b.startTime) < parseHHmm(a.endTime);
}
