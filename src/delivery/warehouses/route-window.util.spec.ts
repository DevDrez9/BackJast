import { boliviaClock, isPastCutoff, isWithinRouteWindow, isoDay, nextDispatchDate } from './route-window.util';

const W = { routeWindowStart: '08:00', routeCutoff: '15:00', workDays: [1, 2, 3, 4, 5, 6] };
// Bolivia = UTC-4: 14:59 en La Paz = 18:59 UTC
const at = (isoUtc: string) => new Date(isoUtc);

describe('ventana de rutas (hora de Bolivia)', () => {
  it('el martes 13/10/2026 a las 14:59 se puede generar; a las 15:00 ya no', () => {
    expect(boliviaClock(at('2026-10-13T18:59:00Z')).weekday).toBe(2);
    expect(isWithinRouteWindow(W, at('2026-10-13T18:59:00Z'))).toBe(true);
    expect(isWithinRouteWindow(W, at('2026-10-13T19:00:00Z'))).toBe(false);
    expect(isWithinRouteWindow(W, at('2026-10-13T11:59:00Z'))).toBe(false); // 07:59
  });

  it('domingo no es hábil', () => {
    expect(isWithinRouteWindow(W, at('2026-10-18T14:00:00Z'))).toBe(false);
    expect(isPastCutoff(W, at('2026-10-18T20:00:00Z'))).toBe(false);
  });

  it('corte: pasado las 15:00 de un día hábil', () => {
    expect(isPastCutoff(W, at('2026-10-13T19:01:00Z'))).toBe(true);
    expect(isPastCutoff(W, at('2026-10-13T18:00:00Z'))).toBe(false);
  });

  it('fecha estimada de salida: hoy antes del corte, el próximo día hábil después', () => {
    expect(isoDay(nextDispatchDate(W, at('2026-10-13T15:00:00Z')))).toBe('2026-10-13');
    expect(isoDay(nextDispatchDate(W, at('2026-10-13T19:30:00Z')))).toBe('2026-10-14');
    // sábado después del corte → lunes
    expect(isoDay(nextDispatchDate(W, at('2026-10-17T20:00:00Z')))).toBe('2026-10-19');
  });

  it('a las 23:00 en La Paz ya es otro día en UTC pero sigue siendo el mismo día en Bolivia', () => {
    expect(isoDay(boliviaClock(at('2026-10-14T03:00:00Z')).date)).toBe('2026-10-13');
  });
});

// ---------------------------------------------------------------- tarde y horarios
import {
  boliviaInstant,
  deliverySlot,
  isPastDeliveryStart,
  isWithinDeliveryWindow,
  overlapMinutes,
  parseReceptionWindow,
} from './route-window.util';

describe('recojo en la mañana y reparto en la tarde', () => {
  const WD = { routeWindowStart: '08:00', routeCutoff: '13:00', deliveryWindowStart: '14:00', deliveryWindowEnd: '19:00', workDays: [1, 2, 3, 4, 5, 6] };

  it('el recojo se rutea 08:00–13:00 y el reparto 14:00–19:00 (hora de Bolivia)', () => {
    expect(isWithinRouteWindow(WD, at('2026-10-13T16:59:00Z'))).toBe(true); // 12:59
    expect(isWithinRouteWindow(WD, at('2026-10-13T17:00:00Z'))).toBe(false); // 13:00
    expect(isWithinDeliveryWindow(WD, at('2026-10-13T17:59:00Z'))).toBe(false); // 13:59
    expect(isWithinDeliveryWindow(WD, at('2026-10-13T18:00:00Z'))).toBe(true); // 14:00
    expect(isWithinDeliveryWindow(WD, at('2026-10-13T23:00:00Z'))).toBe(false); // 19:00
  });

  it('el cron del reparto corre una vez empezada la tarde de un día hábil', () => {
    expect(isPastDeliveryStart(WD, at('2026-10-13T18:05:00Z'))).toBe(true);
    expect(isPastDeliveryStart(WD, at('2026-10-13T15:00:00Z'))).toBe(false);
    expect(isPastDeliveryStart(WD, at('2026-10-18T18:05:00Z'))).toBe(false); // domingo
  });

  it('lo listo antes del corte de las 13:00 se entrega esa misma tarde', () => {
    expect(isoDay(nextDispatchDate(WD, at('2026-10-13T16:30:00Z')))).toBe('2026-10-13'); // 12:30
    expect(isoDay(nextDispatchDate(WD, at('2026-10-13T17:30:00Z')))).toBe('2026-10-14'); // 13:30
  });

  it('boliviaInstant: 14:00 en La Paz = 18:00 UTC', () => {
    expect(boliviaInstant(new Date('2026-10-13T00:00:00Z'), '14:00').toISOString()).toBe('2026-10-13T18:00:00.000Z');
  });
});

describe('horario de recepción del comprador', () => {
  it('valida formato, orden y duración mínima', () => {
    expect(parseReceptionWindow(null, null)).toBeNull();
    expect(parseReceptionWindow('15:00', '18:00')).toEqual({ from: '15:00', to: '18:00' });
    expect(() => parseReceptionWindow('15:00', null)).toThrow('desde y hasta');
    expect(() => parseReceptionWindow('18:00', '15:00')).toThrow('posterior');
    expect(() => parseReceptionWindow('15:00', '15:30')).toThrow('al menos 60 minutos');
    expect(() => parseReceptionWindow('25:00', '26:00')).toThrow('inválida');
  });

  it('franja de entrega = reparto ∩ horario; sin coincidencia suficiente → null', () => {
    const w = { deliveryWindowStart: '14:00', deliveryWindowEnd: '19:00' };
    expect(deliverySlot(w, null)).toEqual({ from: '14:00', to: '19:00' });
    expect(deliverySlot(w, { from: '12:00', to: '16:00' })).toEqual({ from: '14:00', to: '16:00' });
    expect(deliverySlot(w, { from: '18:30', to: '21:00' })).toBeNull(); // solo 30 min
    expect(deliverySlot(w, { from: '08:00', to: '12:00' })).toBeNull();
    expect(overlapMinutes({ from: '14:00', to: '19:00' }, { from: '18:00', to: '20:00' })).toBe(60);
  });
});
