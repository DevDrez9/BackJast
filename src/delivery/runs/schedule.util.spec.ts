import { byWindowEnd, groupByZone, scheduleRoute } from './schedule.util';

const T0 = new Date('2026-10-13T18:00:00Z'); // 14:00 en La Paz
const min = (m: number) => new Date(T0.getTime() + m * 60_000);
const leg = (minutes: number) => ({ durationS: minutes * 60, distanceM: minutes * 300 });

describe('agenda de una ruta con horarios de recepción', () => {
  it('suma tramos y tiempo por parada', () => {
    const s = scheduleRoute(T0, [{ id: 'a' }, { id: 'b' }], [leg(10), leg(5)], 300);
    expect(s.stops.map((x) => x.etaAt)).toEqual([min(10), min(20)]); // 10, +5 servicio, +5
    expect(s.late).toBe(0);
    expect(s.lastStopEndAt).toEqual(min(25));
    expect(s.totalS).toBe(25 * 60);
  });

  it('si llega antes del horario espera, y marca tarde si llega después', () => {
    const s = scheduleRoute(
      T0,
      [
        { id: 'a', window: { fromAt: min(60), toAt: min(120) } },
        { id: 'b', window: { fromAt: min(0), toAt: min(30) } },
      ],
      [leg(10), leg(10)],
      300,
    );
    expect(s.stops[0]).toEqual(expect.objectContaining({ etaAt: min(60), waitS: 50 * 60, late: false }));
    expect(s.stops[1]).toEqual(expect.objectContaining({ etaAt: min(75), late: true }));
    expect(s.late).toBe(1);
  });

  it('orden por fin de horario: los que cierran antes primero, sin horario al final (estable)', () => {
    const ordered = byWindowEnd([
      { id: 'sin1' },
      { id: 'tarde', window: { fromAt: min(0), toAt: min(240) } },
      { id: 'temprano', window: { fromAt: min(0), toAt: min(60) } },
      { id: 'sin2' },
    ]);
    expect(ordered.map((s) => s.id)).toEqual(['temprano', 'tarde', 'sin1', 'sin2']);
  });

  it('agrupa por zona conservando el orden', () => {
    const g = groupByZone([
      { id: '1', zoneId: 'SOP' },
      { id: '2', zoneId: 'SUR' },
      { id: '3', zoneId: 'SOP' },
      { id: '4', zoneId: null },
    ]);
    expect([...g.keys()]).toEqual(['SOP', 'SUR', null]);
    expect(g.get('SOP')!.map((s) => s.id)).toEqual(['1', '3']);
  });
});
