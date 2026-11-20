import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { RunsService } from './runs/runs.service';
import { DeliveryAdminService } from './delivery-admin.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('DeliveryAdminService', () => {
  let service: DeliveryAdminService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      shipment: { findUnique: jest.fn(), findMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn() },
      orderTicket: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
      supportTicket: { updateMany: jest.fn(), create: jest.fn() },
      deliveryProfile: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      deliveryRate: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (cb: any) => cb(prisma));
    const module = await Test.createTestingModule({
      providers: [
        DeliveryAdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: RunsService, useValue: { createPriorityRun: jest.fn().mockResolvedValue(null), cancelPriorityRuns: jest.fn() } },
      ],
    }).compile();
    service = module.get(DeliveryAdminService);
  });

  it('interciudad: marcar llegada a destino (WITH_CARRIER → AT_DEST_CITY) actualiza envío y órdenes', async () => {
    prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'WITH_CARRIER', isIntercity: true, buyer: { userId: 'b' } });
    await service.markArrived('sh1');
    expect(prisma.shipment.updateMany).toHaveBeenCalledWith({
      where: { id: 'sh1', status: 'WITH_CARRIER' },
      data: expect.objectContaining({ status: 'AT_DEST_CITY' }),
    });
    expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
      where: { shipmentId: 'sh1', paymentStatus: 'HELD_IN_ESCROW' },
      data: { deliveryStatus: 'AT_DEST_CITY' },
    });
  });

  it('no marca llegada a un envío local', async () => {
    prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'WITH_CARRIER', isIntercity: false, buyer: { userId: 'b' } });
    await expect(service.markArrived('sh1')).rejects.toThrow('No se puede pasar el envío');
  });

  it('reintento tras falla: vuelve a IN_TRANSIT, órdenes DISPUTED → HELD_IN_ESCROW y cierra los tickets de la falla', async () => {
    prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'FAILED_DELIVERY', isIntercity: false });
    prisma.orderTicket.findMany.mockResolvedValue([{ id: 'o1' }]);

    await service.retry('sh1', 'admin1');

    expect(prisma.shipment.updateMany).toHaveBeenCalledWith({
      where: { id: 'sh1', status: 'FAILED_DELIVERY' },
      data: { status: 'IN_TRANSIT', codeAttempts: 0, failedReason: null },
    });
    expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['o1'] } },
      data: { paymentStatus: 'HELD_IN_ESCROW', deliveryStatus: 'IN_TRANSIT' },
    });
    expect(prisma.supportTicket.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'RESOLVED', supportAgentId: 'admin1', resolutionAction: 'DELIVERY_RETRY' }) }),
    );
  });

  it('asignación manual: rechaza un repartidor de otra ciudad', async () => {
    prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'READY_FOR_PICKUP', isIntercity: false, originDepartment: 'LA_PAZ', originCity: 'La Paz', originZone: 'LA_PAZ:la paz el alto' });
    prisma.deliveryProfile.findUnique.mockResolvedValue({ id: 'r9', userId: 'u9', isVerified: true, isActive: true, department: 'ORURO', city: 'Oruro' });
    await expect(service.assign('sh1', { deliveryProfileId: 'r9', leg: 'PICKUP' })).rejects.toThrow('El repartidor no opera en la zona de origen');
  });

  it('asignación manual: un repartidor de El Alto puede recoger en La Paz (misma zona)', async () => {
    prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'READY_FOR_PICKUP', isIntercity: false, originDepartment: 'LA_PAZ', originCity: 'La Paz', originZone: 'LA_PAZ:la paz el alto' });
    prisma.deliveryProfile.findUnique.mockResolvedValue({ id: 'r9', userId: 'u9', isVerified: true, isActive: true, department: 'LA_PAZ', city: 'El Alto' });
    prisma.shipment.updateMany.mockResolvedValue({ count: 1 });
    await expect(service.assign('sh1', { deliveryProfileId: 'r9', leg: 'PICKUP' })).resolves.toEqual(expect.objectContaining({ message: 'Repartidor asignado', id: 'sh1' }));
  });

  it('tarifa por ciudad exige departamento', async () => {
    await expect(service.upsertDeliveryRate({ city: 'La Paz', fee: 10 })).rejects.toThrow('indica también el departamento');
  });

  it('reporte de liquidación: cuenta recojos y entregas por repartidor sin duplicar envíos', async () => {
    prisma.shipment.findMany.mockResolvedValue([
      { id: 's1', pickupDeliveryId: 'r1', dropoffDeliveryId: 'r1', deliveryFee: new Prisma.Decimal(15), intercityFee: new Prisma.Decimal(0) },
      { id: 's2', pickupDeliveryId: 'r1', dropoffDeliveryId: 'r2', deliveryFee: new Prisma.Decimal(15), intercityFee: new Prisma.Decimal(35) },
    ]);

    const res: any = await service.report('2026-10-01', '2026-10-31');

    const r1 = res.items.find((r: any) => r.deliveryProfileId === 'r1');
    const r2 = res.items.find((r: any) => r.deliveryProfileId === 'r2');
    expect([r1.pickups, r1.dropoffs, r1.shipments, r1.deliveries]).toEqual([2, 1, ['s1', 's2'], 2]);
    expect([r2.pickups, r2.dropoffs]).toEqual([0, 1]);
    expect(res.totalShipments).toBe(2);
  });

  describe('tarifa del delivery prioritario', () => {
    it('crea la tarifa con su priorityFee', async () => {
      prisma.deliveryRate.findFirst.mockResolvedValue(null);
      await service.upsertDeliveryRate({ department: 'LA_PAZ' as any, fee: 10, priorityFee: 18 });
      expect(prisma.deliveryRate.create).toHaveBeenCalledWith({
        data: { department: 'LA_PAZ', city: null, fee: 10, priorityFee: 18, isActive: true },
      });
    });

    it('sin priorityFee: al crear no hay prioritario y al actualizar conserva el que tenía', async () => {
      prisma.deliveryRate.findFirst.mockResolvedValue(null);
      await service.upsertDeliveryRate({ department: 'LA_PAZ' as any, fee: 10 });
      expect(prisma.deliveryRate.create.mock.calls[0][0].data.priorityFee).toBeNull();

      prisma.deliveryRate.findFirst.mockResolvedValue({ id: 'r1', priorityFee: new Prisma.Decimal(20) });
      await service.upsertDeliveryRate({ department: 'LA_PAZ' as any, fee: 12 });
      expect(prisma.deliveryRate.update).toHaveBeenCalledWith({
        where: { id: 'r1' },
        data: expect.objectContaining({ fee: 12, priorityFee: new Prisma.Decimal(20) }),
      });
    });

    it('priorityFee null quita el prioritario de esa tarifa', async () => {
      prisma.deliveryRate.findFirst.mockResolvedValue({ id: 'r1', priorityFee: new Prisma.Decimal(20) });
      await service.upsertDeliveryRate({ department: 'LA_PAZ' as any, fee: 12, priorityFee: null });
      expect(prisma.deliveryRate.update.mock.calls[0][0].data.priorityFee).toBeNull();
    });

    it('no puede ser menor que la tarifa normal (tampoco la que se conserva)', async () => {
      prisma.deliveryRate.findFirst.mockResolvedValue(null);
      await expect(service.upsertDeliveryRate({ department: 'LA_PAZ' as any, fee: 15, priorityFee: 10 })).rejects.toThrow(
        'La tarifa prioritaria no puede ser menor que la tarifa normal',
      );
      prisma.deliveryRate.findFirst.mockResolvedValue({ id: 'r1', priorityFee: new Prisma.Decimal(20) });
      await expect(service.upsertDeliveryRate({ department: 'LA_PAZ' as any, fee: 25 })).rejects.toThrow('no puede ser menor');
      expect(prisma.deliveryRate.create).not.toHaveBeenCalled();
      expect(prisma.deliveryRate.update).not.toHaveBeenCalled();
    });
  });

  it('reporte: separa lo cobrado por delivery normal y prioritario', async () => {
    prisma.shipment.findMany.mockResolvedValue([
      { id: 's1', deliveryType: 'STANDARD', pickupDeliveryId: 'r1', dropoffDeliveryId: 'r1', deliveryFee: new Prisma.Decimal(15), intercityFee: new Prisma.Decimal(0) },
      { id: 's2', deliveryType: 'PRIORITY', pickupDeliveryId: 'r1', dropoffDeliveryId: 'r1', deliveryFee: new Prisma.Decimal(25), intercityFee: new Prisma.Decimal(0) },
      { id: 's3', deliveryType: 'STANDARD', pickupDeliveryId: 'r2', dropoffDeliveryId: 'r3', deliveryFee: new Prisma.Decimal(15), intercityFee: new Prisma.Decimal(35) },
    ]);
    const res: any = await service.report('2026-10-01', '2026-10-31');
    expect(res.byDeliveryType.STANDARD.shipments).toBe(2);
    expect(res.byDeliveryType.STANDARD.fees.toString()).toBe('65');
    expect(res.byDeliveryType.PRIORITY.shipments).toBe(1);
    expect(res.byDeliveryType.PRIORITY.fees.toString()).toBe('25');
    expect(res.totalFees.toString()).toBe('90');
    const r1 = res.items.find((r: any) => r.deliveryProfileId === 'r1');
    expect(r1.priorityDeliveries).toBe(1);
    expect(r1.priorityFees.toString()).toBe('25');
    expect(r1.collectedFees.toString()).toBe('40');
  });

  it('listado de envíos filtra por tipo de delivery', async () => {
    prisma.shipment.count = jest.fn().mockResolvedValue(0);
    prisma.shipment.findMany.mockResolvedValue([]);
    prisma.$transaction = jest.fn().mockImplementation((ops: any[]) => Promise.all(ops));
    await service.listShipments({ deliveryType: 'PRIORITY' as any });
    expect(prisma.shipment.findMany.mock.calls[0][0].where).toEqual(expect.objectContaining({ deliveryType: 'PRIORITY' }));
  });

  it('reporte con rango inválido', async () => {
    await expect(service.report('2026-10-31', '2026-10-01')).rejects.toThrow('Rango de fechas inválido');
  });
});
