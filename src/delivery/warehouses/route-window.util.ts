/**
 * Horarios del depósito en hora de Bolivia (UTC-4, sin horario de verano).
 * - Recojo en la MAÑANA: rutas de recojo de routeWindowStart a routeCutoff
 *   (08:00–13:00 por defecto); en el corte se genera la última ronda.
 * - Reparto en la TARDE: rutas de entrega de deliveryWindowStart a
 *   deliveryWindowEnd (14:00–19:00 por defecto).
 * Lo que la tienda deja listo antes del corte se recoge en la mañana y se
 * entrega esa misma tarde; lo demás, el próximo día hábil.
 * Funciones puras: las usan la cotización, la generación de rutas y los crons.
 */
const BO_OFFSET_MS = -4 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface WindowConfig {
  routeWindowStart: string; // "HH:mm"
  routeCutoff: string; // "HH:mm"
  workDays: number[]; // 1 = lunes … 7 = domingo
}

export interface BoliviaClock {
  /** Medianoche UTC del día de Bolivia (sirve para columnas @db.Date). */
  date: Date;
  /** 1 = lunes … 7 = domingo */
  weekday: number;
  /** Minutos desde la medianoche de Bolivia */
  minutes: number;
}

export function parseHHmm(value: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value ?? '');
  if (!m) throw new Error(`Hora inválida: ${value}`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) throw new Error(`Hora inválida: ${value}`);
  return h * 60 + min;
}

export function boliviaClock(now = new Date()): BoliviaClock {
  const local = new Date(now.getTime() + BO_OFFSET_MS);
  const date = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
  const jsDay = local.getUTCDay(); // 0 = domingo
  return { date, weekday: jsDay === 0 ? 7 : jsDay, minutes: local.getUTCHours() * 60 + local.getUTCMinutes() };
}

/** ¿Se pueden generar rutas de RECOJO ahora? (día hábil, entre el inicio de la mañana y el corte) */
export function isWithinRouteWindow(w: WindowConfig, now = new Date()): boolean {
  const c = boliviaClock(now);
  if (!w.workDays.includes(c.weekday)) return false;
  return c.minutes >= parseHHmm(w.routeWindowStart) && c.minutes < parseHHmm(w.routeCutoff);
}

/** ¿Ya pasó el corte del recojo de hoy (día hábil)? */
export function isPastCutoff(w: WindowConfig, now = new Date()): boolean {
  const c = boliviaClock(now);
  return w.workDays.includes(c.weekday) && c.minutes >= parseHHmm(w.routeCutoff);
}

/**
 * Día en que un pedido listo AHORA se recoge (mañana) y se entrega (tarde):
 * hoy si es día hábil y todavía no pasó el corte del recojo; si no, el próximo
 * día hábil.
 */
export function nextDispatchDate(w: WindowConfig, now = new Date()): Date {
  const c = boliviaClock(now);
  if (w.workDays.includes(c.weekday) && c.minutes < parseHHmm(w.routeCutoff)) return c.date;
  for (let i = 1; i <= 7; i++) {
    const d = new Date(c.date.getTime() + i * DAY_MS);
    const jsDay = d.getUTCDay();
    if (w.workDays.includes(jsDay === 0 ? 7 : jsDay)) return d;
  }
  return new Date(c.date.getTime() + DAY_MS);
}

/** «hoy», «mañana» o «el lun 9 nov» para un día @db.Date (hora de Bolivia). */
export function boliviaDayLabel(day: Date, now = new Date()): string {
  const today = boliviaClock(now).date.getTime();
  const diff = Math.round((day.getTime() - today) / DAY_MS);
  if (diff === 0) return 'hoy';
  if (diff === 1) return 'mañana';
  const wd = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][day.getUTCDay()];
  const mon = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][day.getUTCMonth()];
  return `el ${wd} ${day.getUTCDate()} ${mon}`;
}

/** "YYYY-MM-DD" de una fecha @db.Date. */
export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ reparto (tarde)

/** Ventana del reparto (rutas de entrega) de un depósito: por defecto 14:00–19:00. */
export interface DeliveryWindowConfig {
  deliveryWindowStart: string; // "HH:mm"
  deliveryWindowEnd: string; // "HH:mm"
  workDays: number[];
}

/** ¿Se pueden generar rutas de ENTREGA ahora? (día hábil, dentro del reparto de la tarde) */
export function isWithinDeliveryWindow(w: DeliveryWindowConfig, now = new Date()): boolean {
  const c = boliviaClock(now);
  if (!w.workDays.includes(c.weekday)) return false;
  return c.minutes >= parseHHmm(w.deliveryWindowStart) && c.minutes < parseHHmm(w.deliveryWindowEnd);
}

/** ¿Ya empezó el reparto de hoy? (lo usa el cron que genera las rutas de entrega de la tarde) */
export function isPastDeliveryStart(w: DeliveryWindowConfig, now = new Date()): boolean {
  const c = boliviaClock(now);
  return w.workDays.includes(c.weekday) && c.minutes >= parseHHmm(w.deliveryWindowStart) && c.minutes < parseHHmm(w.deliveryWindowEnd);
}

/** Instante (UTC) de una hora de Bolivia en un día @db.Date. */
export function boliviaInstant(day: Date, hhmm: string): Date {
  return new Date(day.getTime() + parseHHmm(hhmm) * 60_000 - BO_OFFSET_MS);
}

/** "HH:mm" de los minutos desde la medianoche. */
export function formatHHmm(minutes: number): string {
  const m = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// ------------------------------------------------------- horario de recepción

/** Duración mínima del horario en que el comprador puede recibir (minutos). */
export const MIN_RECEPTION_MINUTES = 60;
/** Cuánto debe coincidir el horario del comprador con el reparto de la tarde (minutos). */
export const MIN_RECEPTION_OVERLAP_MINUTES = Number(process.env.RECEPTION_MIN_OVERLAP_MINUTES) || 60;

export interface ReceptionWindow {
  from: string;
  to: string;
}

/**
 * Valida un horario de recepción ("HH:mm"–"HH:mm"). Ambos null = cualquier
 * hora del reparto. Lanza Error con el mensaje para el usuario.
 */
export function parseReceptionWindow(from?: string | null, to?: string | null): ReceptionWindow | null {
  const f = from?.trim() || null;
  const t = to?.trim() || null;
  if (!f && !t) return null;
  if (!f || !t) throw new Error('Indica la hora desde y hasta la que puedes recibir');
  let fm: number;
  let tm: number;
  try {
    fm = parseHHmm(f);
    tm = parseHHmm(t);
  } catch {
    throw new Error('Hora de recepción inválida (usa HH:mm)');
  }
  if (tm <= fm) throw new Error('La hora "hasta" debe ser posterior a la hora "desde"');
  if (tm - fm < MIN_RECEPTION_MINUTES) throw new Error(`El horario de recepción debe ser de al menos ${MIN_RECEPTION_MINUTES} minutos`);
  return { from: formatHHmm(fm), to: formatHHmm(tm) };
}

/** Minutos en que coinciden dos horarios "HH:mm". */
export function overlapMinutes(a: ReceptionWindow, b: ReceptionWindow): number {
  return Math.max(0, Math.min(parseHHmm(a.to), parseHHmm(b.to)) - Math.max(parseHHmm(a.from), parseHHmm(b.from)));
}

/**
 * Franja en que se puede entregar: el reparto del depósito recortado al
 * horario del comprador. null si no coinciden lo suficiente.
 */
export function deliverySlot(w: { deliveryWindowStart: string; deliveryWindowEnd: string }, reception: ReceptionWindow | null): ReceptionWindow | null {
  const delivery = { from: w.deliveryWindowStart, to: w.deliveryWindowEnd };
  if (!reception) return delivery;
  if (overlapMinutes(delivery, reception) < Math.min(MIN_RECEPTION_OVERLAP_MINUTES, parseHHmm(delivery.to) - parseHHmm(delivery.from))) return null;
  return {
    from: formatHHmm(Math.max(parseHHmm(delivery.from), parseHHmm(reception.from))),
    to: formatHHmm(Math.min(parseHHmm(delivery.to), parseHHmm(reception.to))),
  };
}
