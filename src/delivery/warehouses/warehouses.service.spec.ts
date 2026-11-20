import { Test } from '@nestjs/testing';
import { WarehousesService, shelfCodeFor } from './warehouses.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { CustodyService } from '../custody/custody.service';
import { RunsService } from '../runs/runs.service';

/** Depósito: recepción con consolidación por envío y despacho interciudad. */
describe('WarehousesService', () => {
  let service: WarehousesService;
  let prisma: any;
  let custody: any;
  let runs: any;
  let notifications: any;

  const W = { id: 'w1', code: 'LPZ', name: 'Depósito LPZ', isActive: true };
  const order = (over: any = {}) => ({
    id: 'o1',
    deletedAt: null,
    shipmentId: 'sh1',
    paymentStatus: 'HELD_IN_ESCROW',
    deliveryStatus: 'PICKED_UP',
    warehouseId: null,
    shelfCode: null,
    pickupStop: { runId: 'run1' },
    product: { title: 'Polera', sellerId: 's1' },
    shipment: { id: 'sh1', status: 'READY_FOR_PICKUP', deliveryType: 'STANDARD', isIntercity: false, originWarehouseId: 'w1', destWarehouseId: null, buyer: { userId: 'buyer' } },
    ...over,
  });

  beforeEach(async () => {
    prisma = {
      warehouseStaff: { findUnique: jest.fn().mockResolvedValue({ isActive: true, warehouseId: 'w1', warehouse: W }) },
      warehouse: { findUnique: jest.fn().mockResolvedValue(W) },
      orderTicket: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      shipment: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      runStop: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (cb: any) => cb(prisma));
    custody = { record: jest.fn() };
    runs = { maybeComplete: jest.fn() };
    notifications = { createNotification: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        WarehousesService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
        { provide: CustodyService, useValue: custody },
        { provide: RunsService, useValue: runs },
      ],
    }).compile();
    service = module.get(WarehousesService);
  });

  it('recibe un paquete recogido: AT_WAREHOUSE con estante, registro de custodia y cierre de la ruta si corresponde', async () => {
    prisma.orderTicket.findUnique.mockResolvedValue(order());
    const res: any = await service.receive('op1', [], 'o1', 'QR');
    expect(prisma.orderTicket.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'o1', deliveryStatus: 'PICKED_UP', paymentStatus: 'HELD_IN_ESCROW' },
      data: expect.objectContaining({ deliveryStatus: 'AT_WAREHOUSE', warehouseId: 'w1', shelfCode: shelfCodeFor('LPZ', 'sh1') }),
    });
    expect(custody.record.mock.calls[0][0]).toEqual(expect.objectContaining({ type: 'WAREHOUSE_RECEIVED', orderId: 'o1', warehouseId: 'w1', method: 'QR', runId: 'run1' }));
    expect(runs.maybeComplete).toHaveBeenCalledWith('run1');
    // último paquete: el envío queda consolidado y se avisa al comprador
    expect(prisma.shipment.updateMany).toHaveBeenCalledWith({ where: { id: 'sh1', status: 'READY_FOR_PICKUP' }, data: { status: 'AT_WAREHOUSE' } });
    expect(res.shipmentConsolidated).toBe(true);
    expect(notifications.createNotification).toHaveBeenCalledWith('buyer', 'Tu pedido está en el depósito', expect.any(String), 'DELIVERY', '/orders');
  });

  it('si faltan paquetes de otras tiendas, el envío espera (no se consolida)', async () => {
    prisma.orderTicket.findUnique.mockResolvedValue(order());
    prisma.orderTicket.count.mockResolvedValue(1);
    const res: any = await service.receive('op1', [], 'o1', 'QR');
    expect(prisma.shipment.updateMany).not.toHaveBeenCalled();
    expect(res.shipmentConsolidated).toBe(false);
  });

  it('interciudad en el depósito de destino: AT_DEST_CITY y aviso "llegó a tu ciudad"', async () => {
    prisma.orderTicket.findUnique.mockResolvedValue(
      order({ deliveryStatus: 'WITH_CARRIER', pickupStop: null, shipment: { id: 'sh1', status: 'WITH_CARRIER', deliveryType: 'STANDARD', isIntercity: true, originWarehouseId: 'w0', destWarehouseId: 'w1', buyer: { userId: 'buyer' } } }),
    );
    await service.receive('op1', [], 'o1', 'QR');
    expect(prisma.orderTicket.updateMany.mock.calls[0][0].data.deliveryStatus).toBe('AT_DEST_CITY');
    expect(prisma.shipment.updateMany).toHaveBeenCalledWith({ where: { id: 'sh1', status: 'WITH_CARRIER' }, data: expect.objectContaining({ status: 'AT_DEST_CITY' }) });
    expect(custody.record.mock.calls[0][0].type).toBe('DEST_WAREHOUSE_RECEIVED');
  });

  it('la tienda trae el paquete antes de que pase la ruta: sale de la parada (y la parada se salta si quedó vacía)', async () => {
    prisma.orderTicket.findUnique.mockResolvedValue(order({ deliveryStatus: 'READY_FOR_PICKUP', pickupStopId: 'stop1' }));
    await service.receive('op1', [], 'o1', 'MANUAL');
    expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({ where: { id: 'o1', pickupStopId: 'stop1' }, data: { pickupStopId: null } });
    expect(prisma.runStop.updateMany).toHaveBeenCalledWith({ where: { id: 'stop1', status: { in: ['PENDING', 'ARRIVED'] } }, data: expect.objectContaining({ status: 'SKIPPED' }) });
  });

  it('no recibe un paquete en disputa (el escrow queda congelado)', async () => {
    prisma.orderTicket.findUnique.mockResolvedValue(order({ paymentStatus: 'DISPUTED' }));
    await expect(service.receive('op1', [], 'o1', 'QR')).rejects.toThrow('La orden no está pagada o está en disputa');
  });

  it('no recibe en otro depósito ni dos veces', async () => {
    prisma.orderTicket.findUnique.mockResolvedValue(order({ shipment: { ...order().shipment, originWarehouseId: 'otro' } }));
    await expect(service.receive('op1', [], 'o1', 'QR')).rejects.toThrow('no corresponde a este depósito');
    prisma.orderTicket.findUnique.mockResolvedValue(order({ deliveryStatus: 'AT_WAREHOUSE', warehouseId: 'w1', shelfCode: 'LPZ-X' }));
    await expect(service.receive('op1', [], 'o1', 'QR')).rejects.toThrow('ya está en el depósito');
  });

  it('un prioritario no pasa por el depósito', async () => {
    prisma.orderTicket.findUnique.mockResolvedValue(order({ shipment: { ...order().shipment, deliveryType: 'PRIORITY', originWarehouseId: null } }));
    await expect(service.receive('op1', [], 'o1', 'QR')).rejects.toThrow('Este paquete no pasa por el depósito');
  });

  it('solo un operador activo puede recibir', async () => {
    prisma.warehouseStaff.findUnique.mockResolvedValue(null);
    await expect(service.receive('x', [], 'o1', 'QR')).rejects.toThrow('No eres operador de un depósito activo');
  });

  it('despacho interciudad: solo desde AT_WAREHOUSE del depósito de origen', async () => {
    prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'AT_WAREHOUSE', isIntercity: true, originWarehouseId: 'w1', buyer: { userId: 'buyer' } });
    prisma.orderTicket.findMany.mockResolvedValue([{ id: 'o1' }, { id: 'o2' }]);
    await service.dispatchToCarrier('op1', [], 'sh1', { carrierName: 'Trans Copacabana', carrierTrackingCode: 'G-1' });
    expect(prisma.shipment.updateMany.mock.calls[0][0]).toEqual({ where: { id: 'sh1', status: 'AT_WAREHOUSE' }, data: expect.objectContaining({ status: 'WITH_CARRIER', carrierName: 'Trans Copacabana' }) });
    expect(custody.record).toHaveBeenCalledTimes(2);

    prisma.shipment.findUnique.mockResolvedValue({ id: 'sh2', status: 'AT_WAREHOUSE', isIntercity: false, originWarehouseId: 'w1', buyer: { userId: 'buyer' } });
    await expect(service.dispatchToCarrier('op1', [], 'sh2', { carrierName: 'X' })).rejects.toThrow('Solo los envíos interciudad');
  });

  it('ventana de rutas inválida al crear', async () => {
    await expect(
      service.create({ code: 'CBB', name: 'D', department: 'COCHABAMBA', city: 'Cochabamba', address: 'x', lat: -17.3, lng: -66.1, routeWindowStart: '16:00', routeCutoff: '15:00' } as any),
    ).rejects.toThrow('La hora de inicio debe ser anterior al corte');
  });
});
