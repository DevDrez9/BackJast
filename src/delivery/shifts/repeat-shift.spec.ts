import { repeatDue } from './shifts.service';

/** 19-11: 1 vehículo recoge todo el día; el turno PICKUP vuelve a rutear cada N minutos. */
describe('repeatDue (recojo todo el día)', () => {
  // Jueves 19/11/2026 en Bolivia (UTC-4); día 4
  const at = (hhmm: string) => new Date(`2026-11-19T${hhmm}:00-04:00`);
  const today = new Date('2026-11-19T00:00:00.000Z');
  const shift = { repeatEveryMinutes: 60, lastGeneratedOn: today, lastGeneratedAt: at('08:00'), startTime: '08:00', endTime: '18:00', weekdays: [1, 2, 3, 4, 5, 6] };

  it('toca otra vuelta pasados N minutos desde la última', () => {
    expect(repeatDue(shift, at('08:59'))).toBe(false);
    expect(repeatDue(shift, at('09:00'))).toBe(true);
  });

  it('no repite sin la primera generación del día, fuera del turno o en los últimos 15 min', () => {
    expect(repeatDue({ ...shift, lastGeneratedOn: new Date('2026-11-18T00:00:00.000Z') }, at('10:00'))).toBe(false);
    expect(repeatDue({ ...shift, lastGeneratedAt: at('16:30') }, at('17:50'))).toBe(false);
    expect(repeatDue(shift, at('18:30'))).toBe(false);
  });

  it('sin repeatEveryMinutes o día sin turno: nunca', () => {
    expect(repeatDue({ ...shift, repeatEveryMinutes: null }, at('12:00'))).toBe(false);
    expect(repeatDue({ ...shift, weekdays: [1] }, at('12:00'))).toBe(false);
  });
});
