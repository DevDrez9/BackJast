import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RiderEarningsService, weekStartOf } from './rider-earnings.service';

describe('RiderEarningsService (GET /delivery/me/earnings)', () => {
  let prisma: any;
  let service: RiderEarningsService;
  const D = (v: number) => new Prisma.Decimal(v);

  beforeEach(() => {
    prisma = {
      deliveryProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'r1', deletedAt: null, riderType: 'PRIORITY' }) },
      shipment: { findMany: jest.fn().mockResolvedValue([]) },
      custodyEvent: { findMany: jest.fn().mockResolvedValue([]) },
      runStop: { findMany: jest.fn().mockResolvedValue([]) },
    };
    service = new RiderEarningsService(prisma);
  });

  it('semana empieza el lunes', () => {
    expect(weekStartOf('2026-10-15')).toBe('2026-10-12'); // jueves → lunes
    expect(weekStartOf('2026-10-12')).toBe('2026-10-12');
    expect(weekStartOf('2026-10-18')).toBe('2026-10-12'); // domingo
  });

  it('no repartidor: 403', async () => {
    prisma.deliveryProfile.findUnique.mockResolvedValue(null);
    await expect(service.getMyEarnings('u1')).rejects.toThrow(ForbiddenException);
  });

  it('suma envíos entregados como el reporte del admin, por día en hora de Bolivia', async () => {
    prisma.shipment.findMany.mockResolvedValue([
      // 2026-10-14 23:30 Bolivia (= 15 03:30 UTC): cuenta el 14
      { id: 's1', deliveredAt: new Date('2026-10-15T03:30:00Z'), deliveryType: 'PRIORITY', deliveryFee: D(25), intercityFee: D(0), pickupDeliveryId: 'r1', dropoffDeliveryId: 'r1' },
      { id: 's2', deliveredAt: new Date('2026-10-15T18:00:00Z'), deliveryType: 'STANDARD', deliveryFee: D(15), intercityFee: D(10), pickupDeliveryId: null, dropoffDeliveryId: 'r1' },
    ]);
    prisma.custodyEvent.findMany.mockResolvedValue([
      { createdAt: new Date('2026-10-15T19:00:00Z'), shipmentId: 's9' },
      { createdAt: new Date('2026-10-15T20:00:00Z'), shipmentId: 's9' }, // mismo envío el mismo día: 1
    ]);
    prisma.runStop.findMany.mockResolvedValue([{ completedAt: new Date('2026-10-15T13:00:00Z') }]);

    const res: any = await service.getMyEarnings('u1', { from: '2026-10-14', to: '2026-10-15' });
    expect(res).toMatchObject({ deliveries: 2, pickups: 1, dropoffs: 2, priorityDeliveries: 1, failed: 1, pickupStops: 1, paidOutsideApp: true, riderType: 'PRIORITY' });
    expect(res.fees.toString()).toBe('50');
    expect(res.priorityFees.toString()).toBe('25');
    expect(res.items.map((i: any) => i.period)).toEqual(['2026-10-14', '2026-10-15']);
    expect(res.items[1]).toMatchObject({ deliveries: 1, failed: 1, pickupStops: 1 });
    expect(res.items[1].fees.toString()).toBe('25');
    // Solo envíos donde participó
    expect(prisma.shipment.findMany.mock.calls[0][0].where.OR).toEqual([{ pickupDeliveryId: 'r1' }, { dropoffDeliveryId: 'r1' }]);
    expect(res).not.toHaveProperty('pendingSettlement');
  });

  it('agrupa por semana', async () => {
    prisma.shipment.findMany.mockResolvedValue([
      { id: 's1', deliveredAt: new Date('2026-10-13T18:00:00Z'), deliveryType: 'STANDARD', deliveryFee: D(15), intercityFee: D(0), pickupDeliveryId: null, dropoffDeliveryId: 'r1' },
      { id: 's2', deliveredAt: new Date('2026-10-16T18:00:00Z'), deliveryType: 'STANDARD', deliveryFee: D(15), intercityFee: D(0), pickupDeliveryId: null, dropoffDeliveryId: 'r1' },
    ]);
    const res: any = await service.getMyEarnings('u1', { from: '2026-10-01', to: '2026-10-31', groupBy: 'week' });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({ period: '2026-10-12', deliveries: 2 });
  });

  it('rango inválido o mayor a 366 días: 400', async () => {
    await expect(service.getMyEarnings('u1', { from: '2026-10-31', to: '2026-10-01' })).rejects.toThrow('Rango de fechas inválido');
    await expect(service.getMyEarnings('u1', { from: '2024-01-01', to: '2026-10-01' })).rejects.toThrow('El rango máximo es de 366 días');
  });
});
