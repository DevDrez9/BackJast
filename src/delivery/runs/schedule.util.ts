import { RouteLeg } from '../routing/routing.types';

/**
 * Agenda de una ruta: ETA de cada parada con el horario de recepción del
 * comprador. Si el repartidor llega antes del horario, espera; si llega
 * después, la parada queda "tarde". Funciones puras (sin Prisma).
 */
export interface TimeWindow {
  fromAt: Date;
  toAt: Date;
}

export interface ScheduleStop {
  id: string;
  window?: TimeWindow | null;
}

export interface ScheduledStop {
  id: string;
  etaAt: Date;
  /** Segundos de espera hasta que abre el horario del comprador */
  waitS: number;
  late: boolean;
}

export interface Schedule {
  stops: ScheduledStop[];
  late: number;
  /** Fin de la última parada (sin la vuelta al depósito) */
  lastStopEndAt: Date;
  /** Duración total desde la salida (manejo + paradas + esperas), sin la vuelta */
  totalS: number;
}

export function scheduleRoute(startAt: Date, stops: ScheduleStop[], legs: RouteLeg[], serviceS: number): Schedule {
  let t = startAt.getTime();
  let late = 0;
  const out: ScheduledStop[] = [];
  stops.forEach((s, i) => {
    t += (legs[i]?.durationS ?? 0) * 1000;
    let waitS = 0;
    if (s.window && t < s.window.fromAt.getTime()) {
      waitS = Math.round((s.window.fromAt.getTime() - t) / 1000);
      t = s.window.fromAt.getTime();
    }
    const isLate = !!s.window && t > s.window.toAt.getTime();
    if (isLate) late++;
    out.push({ id: s.id, etaAt: new Date(t), waitS, late: isLate });
    t += serviceS * 1000;
  });
  return { stops: out, late, lastStopEndAt: new Date(t), totalS: Math.round((t - startAt.getTime()) / 1000) };
}

/** Orden por fin de horario (los que cierran antes van primero); sin horario al final. Estable. */
export function byWindowEnd<T extends ScheduleStop>(stops: T[]): T[] {
  return stops
    .map((s, i) => ({ s, i }))
    .sort((a, b) => {
      const ea = a.s.window ? a.s.window.toAt.getTime() : Number.POSITIVE_INFINITY;
      const eb = b.s.window ? b.s.window.toAt.getTime() : Number.POSITIVE_INFINITY;
      return ea - eb || a.i - b.i;
    })
    .map((x) => x.s);
}

/** Agrupa paradas por zona (null = sin zona) conservando el orden de aparición. */
export function groupByZone<T extends { zoneId: string | null }>(stops: T[]): Map<string | null, T[]> {
  const out = new Map<string | null, T[]>();
  for (const s of stops) {
    const list = out.get(s.zoneId) ?? [];
    list.push(s);
    out.set(s.zoneId, list);
  }
  return out;
}
