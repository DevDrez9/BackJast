import { Test } from '@nestjs/testing';
import { RunsService } from './runs.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { CustodyService } from '../custody/custody.service';
import { RoutingService } from '../routing/routing.service';
import { ArrivalNotifier } from '../tracking/arrival-notifier.service';

/** Rutas estándar: aceptar, recoger en tiendas, cargar en el depósito y cierre. */
describe('RunsService', () => {
  let service: RunsService;
  let prisma: any;
  let custody: any;
  let arrivals: any;

  const rider = { id: 'r1', userId: 'riderUser', isVerified: true, isActive: true, deletedAt: null, riderType: 'STANDARD', department: 'LA_PAZ', city: 'La Paz' };

  beforeEach(async () => {
    prisma = {
      deliveryProfile: { findUnique: jest.fn().mockResolvedValue(rider) },
      deliveryRun: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn(),
        create: jest.fn(),
      },
      runStop: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(0),
      },
      orderTicket: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), count: jest.fn().mockResolvedValue(0) },
      shipment: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findUnique: jest.fn().mockResolvedValue(null) },
      buyerProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'buyer' }) },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)));
    custody = { record: jest.fn() };
    arrivals = { storeUserIds: jest.fn().mockResolvedValue(['storeOwner']), arrived: jest.fn(), near: jest.fn(), progress: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        RunsService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: CustodyService, useValue: custody },
        { provide: RoutingService, useValue: { eta: jest.fn().mockResolvedValue({ durationS: 60, distanceM: 300 }), route: jest.fn(), providerName: 'LOCAL' } },
        { provide: ArrivalNotifier, useValue: arrivals },
      ],
    }).compile();
    service = module.get(RunsService);
  });

  describe('iniciar (las rutas las asigna el turno)', () => {
    it('con varias rutas asignadas se hacen de a una', async () => {
      prisma.deliveryRun.findUnique.mockResolvedValue({ id: 'run2', type: 'PICKUP', status: 'ASSIGNED', riderId: 'r1', stops: [] });
      prisma.deliveryRun.count.mockResolvedValue(1);
      await expect(service.start('riderUser', 'run2')).rejects.toThrow('Termina tu ruta en curso antes de iniciar la siguiente');
      expect(prisma.deliveryRun.count).toHaveBeenCalledWith({ where: { riderId: 'r1', status: 'IN_PROGRESS', id: { not: 'run2' } } });
    });

    it('la ruta de otro repartidor no se puede iniciar', async () => {
      prisma.deliveryRun.findUnique.mockResolvedValue({ id: 'run2', type: 'PICKUP', status: 'ASSIGNED', riderId: 'otro', stops: [] });
      await expect(service.start('riderUser', 'run2')).rejects.toThrow('Esta ruta no es tuya');
    });
  });

  describe('recojo en tienda (ruta de recojo)', () => {
    const order = (over: any = {}) => ({
      id: 'o1',
      shipmentId: 'sh1',
      paymentStatus: 'HELD_IN_ESCROW',
      pickupStop: { id: 'stop1', runId: 'run1', run: { riderId: 'r1', status: 'IN_PROGRESS' } },
      shipment: { id: 'sh1' },
      product: { title: 'Polera', sellerId: 's1' },
      ...over,
    });

    it('marca PICKED_UP, registra custodia y cierra la parada si era el último pedido de la tienda', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order());
      const res: any = await service.pickupPackage('r1', 'riderUser', 'o1', 'QR', { lat: -16.5, lng: -68.1 });
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { id: 'o1', deliveryStatus: 'READY_FOR_PICKUP', pickupStopId: 'stop1' },
        data: expect.objectContaining({ deliveryStatus: 'PICKED_UP' }),
      });
      expect(custody.record.mock.calls[0][0]).toEqual(expect.objectContaining({ type: 'STORE_PICKUP', orderId: 'o1', runId: 'run1', method: 'QR' }));
      expect(prisma.runStop.update).toHaveBeenCalledWith({ where: { id: 'stop1' }, data: expect.objectContaining({ status: 'DONE' }) });
      expect(res.stopDone).toBe(true);
    });

    it('no recoge un pedido en disputa ni uno de otra ruta', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order({ paymentStatus: 'DISPUTED' }));
      await expect(service.pickupPackage('r1', 'u', 'o1', 'QR')).rejects.toThrow('La orden no está pagada o está en disputa');
      prisma.orderTicket.findUnique.mockResolvedValue(order({ pickupStop: { id: 'stop1', runId: 'run1', run: { riderId: 'otro', status: 'IN_PROGRESS' } } }));
      await expect(service.pickupPackage('r1', 'u', 'o1', 'QR')).rejects.toThrow('Este paquete no está en tu ruta de recojo');
    });

    it('escanear el mismo paquete dos veces no lo recoge dos veces', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order());
      prisma.orderTicket.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.pickupPackage('r1', 'u', 'o1', 'QR')).rejects.toThrow('La orden ya fue recogida o no está lista');
      expect(custody.record).not.toHaveBeenCalled();
    });
  });

  describe('carga en el depósito (ruta de entrega)', () => {
    it('con todos los paquetes cargados el envío pasa a IN_TRANSIT a nombre del repartidor', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'o1', shipmentId: 'sh1', paymentStatus: 'HELD_IN_ESCROW', warehouseId: 'w1', shipment: { id: 'sh1', status: 'AT_WAREHOUSE', isIntercity: false, buyerId: 'b1' } });
      prisma.runStop.findFirst.mockResolvedValue({ id: 'st', runId: 'run1', run: {} });
      const res: any = await service.loadPackage('r1', 'riderUser', 'o1', 'QR');
      expect(prisma.shipment.updateMany).toHaveBeenCalledWith({ where: { id: 'sh1', status: 'AT_WAREHOUSE' }, data: expect.objectContaining({ status: 'IN_TRANSIT', dropoffDeliveryId: 'r1' }) });
      expect(custody.record.mock.calls[0][0].type).toBe('LOADED_FOR_DELIVERY');
      expect(res.shipmentLoaded).toBe(true);
    });

    it('si falta otro paquete del mismo envío, el envío sigue en el depósito', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'o1', shipmentId: 'sh1', paymentStatus: 'HELD_IN_ESCROW', warehouseId: 'w1', shipment: { id: 'sh1', status: 'AT_WAREHOUSE', isIntercity: false, buyerId: 'b1' } });
      prisma.runStop.findFirst.mockResolvedValue({ id: 'st', runId: 'run1', run: {} });
      prisma.orderTicket.count.mockResolvedValue(1);
      const res: any = await service.loadPackage('r1', 'riderUser', 'o1', 'QR');
      expect(prisma.shipment.updateMany).not.toHaveBeenCalled();
      expect(res.shipmentLoaded).toBe(false);
    });

    it('un envío que no está en su ruta: 403', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'o1', shipmentId: 'sh1', paymentStatus: 'HELD_IN_ESCROW', shipment: { id: 'sh1', status: 'AT_WAREHOUSE', isIntercity: false } });
      prisma.runStop.findFirst.mockResolvedValue(null);
      await expect(service.loadPackage('r1', 'u', 'o1', 'QR')).rejects.toThrow('Este paquete no está en tu ruta de entrega');
    });
  });

  describe('cierre', () => {
    it('una ruta de recojo no se cierra mientras haya paquetes recogidos sin recibir en el depósito', async () => {
      prisma.deliveryRun.findUnique.mockResolvedValue({ id: 'run1', type: 'PICKUP', status: 'IN_PROGRESS', stops: [{ id: 'a', type: 'STORE_PICKUP', status: 'DONE' }, { id: 'w', type: 'WAREHOUSE', status: 'PENDING' }] });
      prisma.orderTicket.count.mockResolvedValue(2);
      await expect(service.maybeComplete('run1')).resolves.toBe(false);
      prisma.orderTicket.count.mockResolvedValue(0);
      await expect(service.maybeComplete('run1')).resolves.toBe(true);
      expect(prisma.deliveryRun.updateMany).toHaveBeenCalledWith({ where: { id: 'run1', status: { in: ['ASSIGNED', 'IN_PROGRESS'] } }, data: expect.objectContaining({ status: 'COMPLETED' }) });
    });

    it('una entrega hecha cierra su parada y avisa el progreso a los demás compradores', async () => {
      prisma.runStop.findMany.mockResolvedValue([{ id: 'st', runId: 'run1' }]);
      prisma.deliveryRun.findUnique.mockResolvedValue({ id: 'run1', type: 'DELIVERY', status: 'IN_PROGRESS', stops: [{ id: 'st', type: 'BUYER_DROPOFF', status: 'DONE' }, { id: 'st2', type: 'BUYER_DROPOFF', status: 'PENDING' }] });
      await service.onShipmentDelivered('sh1');
      expect(prisma.runStop.update).toHaveBeenCalledWith({ where: { id: 'st' }, data: expect.objectContaining({ status: 'DONE' }) });
      expect(arrivals.progress).toHaveBeenCalledWith('run1');
    });
  });

  it('iniciar una ruta de entrega sin nada cargado no se permite; lo no cargado sale de la ruta', async () => {
    const stops = (status: string) => [
      { id: 'a', type: 'BUYER_DROPOFF', status: 'PENDING', shipment: { status, orders: [] }, orders: [] },
      { id: 'b', type: 'BUYER_DROPOFF', status: 'PENDING', shipment: { status: 'AT_WAREHOUSE', orders: [] }, orders: [] },
    ];
    prisma.deliveryRun.findUnique.mockResolvedValue({ id: 'run1', type: 'DELIVERY', status: 'ASSIGNED', riderId: 'r1', rider: null, stops: stops('AT_WAREHOUSE') });
    await expect(service.start('riderUser', 'run1')).rejects.toThrow('Carga al menos un paquete');
    prisma.deliveryRun.findUnique.mockResolvedValue({ id: 'run1', type: 'DELIVERY', status: 'ASSIGNED', riderId: 'r1', rider: null, stops: stops('IN_TRANSIT') });
    const res: any = await service.start('riderUser', 'run1');
    expect(prisma.runStop.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['b'] } }, data: expect.objectContaining({ status: 'SKIPPED' }) });
    expect(res.skipped).toBe(1);
  });
});
