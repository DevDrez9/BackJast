import { inGenerationWindow, isShiftOn, shiftTimesError, shiftsOverlap, upcomingOccurrences } from './shift-time.util';

// 2026-11-05 es jueves (4). 14:00 UTC = 10:00 en Bolivia.
const at = (iso: string) => new Date(iso);
const recojo = { weekdays: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '11:00' };

describe('Horario de los turnos', () => {
  it('en curso solo el día y dentro de las horas (hora de Bolivia)', () => {
    expect(isShiftOn(recojo, at('2026-11-05T14:00:00Z'))).toBe(true); // jue 10:00
    expect(isShiftOn(recojo, at('2026-11-05T15:00:00Z'))).toBe(false); // jue 11:00 (fin excluido)
    expect(isShiftOn(recojo, at('2026-11-07T14:00:00Z'))).toBe(false); // sábado
  });

  it('las rutas se generan desde 15 min antes del inicio', () => {
    expect(inGenerationWindow(recojo, at('2026-11-05T12:50:00Z'), 15)).toBe(true); // 08:50
    expect(inGenerationWindow(recojo, at('2026-11-05T12:40:00Z'), 15)).toBe(false); // 08:40
  });

  it('próximas fechas: hoy si no terminó, y los días que tocan', () => {
    const next = upcomingOccurrences(recojo, at('2026-11-05T14:00:00Z'), 7);
    expect(next.map((n) => n.date)).toEqual(['2026-11-05', '2026-11-06', '2026-11-09', '2026-11-10', '2026-11-11']);
    expect(next[0].startAt.toISOString()).toBe('2026-11-05T13:00:00.000Z');
  });

  it('valida el horario', () => {
    expect(shiftTimesError({ weekdays: [], startTime: '09:00', endTime: '11:00' })).toMatch(/al menos un día/);
    expect(shiftTimesError({ weekdays: [8], startTime: '09:00', endTime: '11:00' })).toMatch(/1 \(lunes\)/);
    expect(shiftTimesError({ weekdays: [1], startTime: '11:00', endTime: '09:00' })).toMatch(/posterior/);
    expect(shiftTimesError({ weekdays: [1], startTime: '9h', endTime: '11:00' })).toMatch(/HH:mm/);
    expect(shiftTimesError(recojo)).toBeNull();
  });

  it('superposición', () => {
    expect(shiftsOverlap(recojo, { weekdays: [5], startTime: '10:30', endTime: '12:00' })).toBe(true);
    expect(shiftsOverlap(recojo, { weekdays: [6], startTime: '10:30', endTime: '12:00' })).toBe(false);
    expect(shiftsOverlap(recojo, { weekdays: [1], startTime: '11:00', endTime: '12:00' })).toBe(false);
  });
});
