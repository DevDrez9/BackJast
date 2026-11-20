import { estimateFromShifts, nextShiftSlot, ShiftScheduleRow } from './shift-schedule';

/** Turnos del seed: recojo Sopocachi 09–11, recojo ciudad 11–13, entregas 14–19 (lun–sáb). */
describe('fechas estimadas con turnos (BT5)', () => {
  const row = (id: string, type: any, startTime: string, endTime: string, over: Partial<ShiftScheduleRow> = {}): ShiftScheduleRow => ({
    id, type, zoneId: null, weekdays: [1, 2, 3, 4, 5, 6], startTime, endTime, lastGeneratedOn: null, ...over,
  });
  const pickups = [row('sop', 'PICKUP', '09:00', '11:00', { zoneId: 'z-sop' }), row('resto', 'PICKUP', '11:00', '13:00')];
  const deliveries = [row('ent', 'DELIVERY', '14:00', '19:00')];
  const bo = (iso: string) => new Date(`${iso}-04:00`); // hora de Bolivia
  const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

  it('listo a la mañana: recojo de su zona y reparto esa misma tarde', () => {
    const e = estimateFromShifts(pickups, deliveries, { pickupZoneId: 'z-sop' }, bo('2026-11-05T08:00:00'))!;
    expect(e.pickup.shiftId).toBe('sop');
    expect(e.dispatchDate).toEqual(day('2026-11-05'));
    expect(e.deliveryWindow).toEqual({ from: '14:00', to: '19:00' });
  });

  it('listo a las 17:54 (ya pasaron los recojos de hoy): sale a reparto mañana', () => {
    const e = estimateFromShifts(pickups, deliveries, { pickupZoneId: 'z-sop' }, bo('2026-11-05T17:54:00'))!;
    expect(e.pickup.date).toEqual(day('2026-11-06'));
    expect(e.dispatchDate).toEqual(day('2026-11-06'));
  });

  it('listo el sábado a la tarde: el lunes (domingo no hay turnos)', () => {
    const e = estimateFromShifts(pickups, deliveries, {}, bo('2026-11-07T15:00:00'))!;
    expect(e.dispatchDate).toEqual(day('2026-11-09'));
  });

  it('pasada la hora de generar el de su zona, entra en el de toda la ciudad', () => {
    const hoy = [row('sop', 'PICKUP', '09:00', '11:00', { zoneId: 'z-sop', lastGeneratedOn: day('2026-11-05') }), row('resto', 'PICKUP', '11:00', '13:00')];
    const e = estimateFromShifts(hoy, deliveries, { pickupZoneId: 'z-sop' }, bo('2026-11-05T09:30:00'))!;
    expect(e.pickup.shiftId).toBe('resto');
    expect(e.dispatchDate).toEqual(day('2026-11-05'));
  });

  it('respeta el horario de recepción del comprador', () => {
    const two = [row('tarde', 'DELIVERY', '14:00', '16:00'), row('noche', 'DELIVERY', '17:00', '20:00')];
    const e = estimateFromShifts(pickups, two, { reception: { from: '18:00', to: '21:00' } }, bo('2026-11-05T08:00:00'))!;
    expect(e.delivery.shiftId).toBe('noche');
    expect(e.deliveryWindow).toEqual({ from: '18:00', to: '20:00' });
  });

  it('un turno de hoy que todavía no se generó (servidor apagado) y sigue en curso cuenta', () => {
    const slot = nextShiftSlot([row('resto', 'PICKUP', '11:00', '13:00')], null, bo('2026-11-05T12:00:00'));
    expect(slot?.date).toEqual(day('2026-11-05'));
    const done = nextShiftSlot([row('resto', 'PICKUP', '11:00', '13:00', { lastGeneratedOn: day('2026-11-05') })], null, bo('2026-11-05T12:00:00'));
    expect(done?.date).toEqual(day('2026-11-06'));
  });

  it('interciudad: entrega después de los días de viaje; la salida es el día del recojo', () => {
    const e = estimateFromShifts(pickups, deliveries, { isIntercity: true, estimatedDays: 2 }, bo('2026-11-05T08:00:00'))!;
    expect(e.dispatchDate).toEqual(day('2026-11-05'));
    expect(e.deliveryDate).toEqual(day('2026-11-07'));
  });
});
