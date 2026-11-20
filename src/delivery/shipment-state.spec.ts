import { BadRequestException } from '@nestjs/common';
import { DeliveryStatus as S } from '@prisma/client';
import { assertTransition, canTransition, confirmationDeadlineFrom, normalizeCity } from './shipment-state';

describe('Máquina de estados del envío', () => {
  describe('ruta local', () => {
    it.each([
      [S.AWAITING_STORE, S.READY_FOR_PICKUP, 'SYSTEM'],
      [S.READY_FOR_PICKUP, S.ASSIGNED, 'PICKUP_DELIVERY'],
      [S.READY_FOR_PICKUP, S.ASSIGNED, 'ADMIN'],
      [S.ASSIGNED, S.PICKED_UP, 'SYSTEM'],
      [S.PICKED_UP, S.IN_TRANSIT, 'PICKUP_DELIVERY'],
      [S.IN_TRANSIT, S.DELIVERED, 'DROPOFF_DELIVERY'],
    ] as const)('%s → %s por %s', (from, to, actor) => {
      expect(canTransition(from, to, actor, false)).toBe(true);
    });

    it('un envío local no pasa por el transporte interciudad', () => {
      expect(canTransition(S.PICKED_UP, S.WITH_CARRIER, 'PICKUP_DELIVERY', false)).toBe(false);
    });
  });

  describe('ruta interciudad', () => {
    it.each([
      [S.PICKED_UP, S.WITH_CARRIER, 'PICKUP_DELIVERY'],
      [S.WITH_CARRIER, S.AT_DEST_CITY, 'ADMIN'],
      [S.AT_DEST_CITY, S.IN_TRANSIT, 'DROPOFF_DELIVERY'],
      [S.IN_TRANSIT, S.DELIVERED, 'DROPOFF_DELIVERY'],
    ] as const)('%s → %s por %s', (from, to, actor) => {
      expect(canTransition(from, to, actor, true)).toBe(true);
    });

    it('no puede saltarse el transporte e ir directo al comprador', () => {
      expect(canTransition(S.PICKED_UP, S.IN_TRANSIT, 'PICKUP_DELIVERY', true)).toBe(false);
    });

    it('la llegada a destino solo la marca el admin', () => {
      expect(canTransition(S.WITH_CARRIER, S.AT_DEST_CITY, 'PICKUP_DELIVERY', true)).toBe(false);
    });
  });

  describe('permisos y saltos inválidos', () => {
    it('nadie entrega sin haber salido (READY_FOR_PICKUP → DELIVERED)', () => {
      for (const actor of ['SYSTEM', 'PICKUP_DELIVERY', 'DROPOFF_DELIVERY', 'ADMIN'] as const) {
        expect(canTransition(S.READY_FOR_PICKUP, S.DELIVERED, actor, false)).toBe(false);
      }
    });

    it('el admin NO puede marcar DELIVERED: solo el repartidor con el PIN', () => {
      expect(canTransition(S.IN_TRANSIT, S.DELIVERED, 'ADMIN', false)).toBe(false);
    });

    it('un estado final no se mueve', () => {
      expect(canTransition(S.DELIVERED, S.IN_TRANSIT, 'ADMIN', false)).toBe(false);
      expect(canTransition(S.RETURNED_TO_STORE, S.IN_TRANSIT, 'ADMIN', false)).toBe(false);
    });

    it('falla → reintento o devolución, solo admin', () => {
      expect(canTransition(S.IN_TRANSIT, S.FAILED_DELIVERY, 'DROPOFF_DELIVERY', false)).toBe(true);
      expect(canTransition(S.FAILED_DELIVERY, S.IN_TRANSIT, 'ADMIN', true)).toBe(true);
      expect(canTransition(S.FAILED_DELIVERY, S.RETURNED_TO_STORE, 'ADMIN', false)).toBe(true);
      expect(canTransition(S.FAILED_DELIVERY, S.IN_TRANSIT, 'DROPOFF_DELIVERY', false)).toBe(false);
    });

    it('assertTransition lanza BadRequest con un mensaje claro', () => {
      expect(() => assertTransition(S.AWAITING_STORE, S.DELIVERED, 'ADMIN', false)).toThrow(BadRequestException);
      expect(() => assertTransition(S.AWAITING_STORE, S.DELIVERED, 'ADMIN', false)).toThrow('No se puede pasar el envío de AWAITING_STORE a DELIVERED');
    });
  });

  it('la ventana de reclamo tras la entrega es de 24 h', () => {
    const now = new Date('2026-10-01T12:00:00Z');
    expect(confirmationDeadlineFrom(now).toISOString()).toBe('2026-10-02T12:00:00.000Z');
  });

  it('normalizeCity ignora mayúsculas, espacios y tildes', () => {
    expect(normalizeCity('  Potosí ')).toBe(normalizeCity('potosi'));
    expect(normalizeCity(null)).toBe('');
  });
});
