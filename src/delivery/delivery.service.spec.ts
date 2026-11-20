import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { RunsService } from './runs/runs.service';
import { CustodyService } from './custody/custody.service';
import { DeliveryService } from './delivery.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { encryptDeterministic } from '../utils/encryption.util';

process.env.ENCRYPTION_SECRET = process.env.ENCRYPTION_SECRET || 'test-secret';

/**
 * Repartidor: asignación automática del prioritario, recojo por tienda, entrega con PIN
 * (dispara la ventana de 24 h del escrow) y entrega fallida (disputa).
 */
describe('DeliveryService', () => {
  let service: DeliveryService;
  let prisma: any;
  let notifications: any;
  let runs: any;

  // Repartidor PRIORITY: ve el pool (prioritarios + envíos viejos sin depósito)
  const rider = { id: 'r1', userId: 'riderUser', isVerified: true, isActive: true, deletedAt: null, department: 'LA_PAZ', city: 'La Paz', riderType: 'PRIORITY' };

  beforeEach(async () => {
    prisma = {
      deliveryProfile: { findUnique: jest.fn().mockResolvedValue(rider) },
      shipment: { findUnique: jest.fn(), findMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn() },
      orderTicket: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 1 }), count: jest.fn() },
      supportTicket: { create: jest.fn() },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (cb: any) => cb(prisma));
    notifications = { createNotification: jest.fn() };
    runs = {
      createPriorityRun: jest.fn().mockResolvedValue(null),
      onPriorityPickedUp: jest.fn(),
      onShipmentDelivered: jest.fn().mockResolvedValue(undefined),
      onShipmentFailed: jest.fn().mockResolvedValue(undefined),
      pickupPackage: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DeliveryService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
        { provide: RunsService, useValue: runs },
        { provide: CustodyService, useValue: { record: jest.fn().mockResolvedValue({}) } },
      ],
    }).compile();
    service = module.get(DeliveryService);
  });

  describe('perfil del repartidor', () => {
    it.each([
      [null, 'No eres repartidor'],
      [{ ...rider, isVerified: false }, 'Tu cuenta de repartidor aún no está verificada'],
      [{ ...rider, isActive: false }, 'Tu cuenta de repartidor está inactiva'],
    ])('rechaza %#', async (profile, msg) => {
      prisma.deliveryProfile.findUnique.mockResolvedValue(profile);
      await expect(service.listMine('riderUser')).rejects.toThrow(msg);
    });
  });

  describe('assignPriority (despacho automático, el repartidor no elige)', () => {
    const ready = (over: any = {}) => ({ id: 'sh1', status: 'READY_FOR_PICKUP', deliveryType: 'PRIORITY', isIntercity: false, pickupDeliveryId: null, originZone: 'LA_PAZ:la paz el alto', buyer: { userId: 'b' }, ...over });

    it('READY_FOR_PICKUP: queda ASSIGNED a la moto, que también entrega, y se crea su ruta tienda → comprador', async () => {
      prisma.shipment.findUnique.mockResolvedValue(ready());
      await expect(service.assignPriority('sh1', 'r1')).resolves.toBe(true);
      expect(prisma.shipment.updateMany).toHaveBeenCalledWith({
        where: { id: 'sh1', status: 'READY_FOR_PICKUP', pickupDeliveryId: null },
        data: expect.objectContaining({ status: 'ASSIGNED', pickupDeliveryId: 'r1', dropoffDeliveryId: 'r1' }),
      });
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({ where: { shipmentId: 'sh1', deliveryStatus: 'READY_FOR_PICKUP' }, data: { deliveryStatus: 'ASSIGNED' } });
      expect(runs.createPriorityRun).toHaveBeenCalledWith('sh1', 'r1');
    });

    it('si otra asignación ganó (updateMany sin filas) devuelve false y no crea ruta', async () => {
      prisma.shipment.findUnique.mockResolvedValue(ready());
      prisma.shipment.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(service.assignPriority('sh1', 'r1')).resolves.toBe(false);
      expect(runs.createPriorityRun).not.toHaveBeenCalled();
    });

    it.each([
      ['ya tiene moto', { pickupDeliveryId: 'r9' }],
      ['no está listo', { status: 'AWAITING_STORE' }],
      ['es estándar (va en rutas del turno)', { deliveryType: 'STANDARD' }],
    ])('no asigna si %s', async (_label, over) => {
      prisma.shipment.findUnique.mockResolvedValue(ready(over));
      await expect(service.assignPriority('sh1', 'r1')).resolves.toBe(false);
      expect(prisma.shipment.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('recojo en tienda', () => {
    const order = (over: any = {}) => ({
      id: 'o1', shipmentId: 'sh1', paymentStatus: 'HELD_IN_ESCROW',
      shipment: { pickupDeliveryId: 'r1', status: 'ASSIGNED', isIntercity: false },
      product: { title: 'X', seller: { userId: 'sellerUser' } },
      ...over,
    });

    it('al recoger la última orden el envío pasa a PICKED_UP', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order());
      prisma.orderTicket.count.mockResolvedValue(0);

      const res = await service.pickupOrder('riderUser', 'o1');

      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { id: 'o1', deliveryStatus: 'ASSIGNED' },
        data: expect.objectContaining({ deliveryStatus: 'PICKED_UP' }),
      });
      expect(prisma.shipment.updateMany).toHaveBeenCalledWith({
        where: { id: 'sh1', status: 'ASSIGNED' },
        data: expect.objectContaining({ status: 'PICKED_UP' }),
      });
      expect(res.shipmentPickedUp).toBe(true);
    });

    it('si faltan tiendas, el envío sigue ASSIGNED', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order());
      prisma.orderTicket.count.mockResolvedValue(1);
      const res = await service.pickupOrder('riderUser', 'o1');
      expect(prisma.shipment.updateMany).not.toHaveBeenCalled();
      expect(res.shipmentPickedUp).toBe(false);
    });

    it('no recoge una orden en disputa', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order({ paymentStatus: 'DISPUTED' }));
      await expect(service.pickupOrder('riderUser', 'o1')).rejects.toThrow('La orden no está pagada o está en disputa');
    });

    it('otro repartidor no puede recogerla', async () => {
      prisma.orderTicket.findUnique.mockResolvedValue(order({ shipment: { pickupDeliveryId: 'otro', status: 'ASSIGNED' } }));
      await expect(service.pickupOrder('riderUser', 'o1')).rejects.toThrow(ForbiddenException);
    });
  });

  describe('recojo por tienda (BN3)', () => {
    const ord = (id: string, sellerUserId = 'sellerUser', over: any = {}) => ({
      id, deliveryStatus: 'ASSIGNED', pickupStopId: null, product: { sellerId: 's-' + sellerUserId, seller: { userId: sellerUserId } }, ...over,
    });
    const ship = (orders: any[], over: any = {}) => ({ id: 'sh1', pickupDeliveryId: 'r1', status: 'ASSIGNED', isIntercity: false, orders, ...over });

    it('marca todas las órdenes de la tienda en una sola llamada y cierra el envío', async () => {
      prisma.shipment.findUnique.mockResolvedValue(ship([ord('o1'), ord('o2')]));
      prisma.orderTicket.count.mockResolvedValue(0);
      const res = await service.pickupSellerOrders('riderUser', 'sh1', 's-sellerUser');
      expect(prisma.shipment.findUnique.mock.calls[0][0].include.orders.where).toMatchObject({ product: { sellerId: 's-sellerUser' } });
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledTimes(2);
      expect(prisma.shipment.updateMany).toHaveBeenCalledWith({ where: { id: 'sh1', status: 'ASSIGNED' }, data: expect.objectContaining({ status: 'PICKED_UP' }) });
      expect(res).toMatchObject({ shipmentPickedUp: true, pickedUpOrderIds: ['o1', 'o2'] });
      // un solo aviso a la tienda
      expect(notifications.createNotification).toHaveBeenCalledTimes(1);
      expect(runs.onPriorityPickedUp).toHaveBeenCalledWith('sh1');
    });

    it('si falta otra tienda el envío sigue ASSIGNED', async () => {
      prisma.shipment.findUnique.mockResolvedValue(ship([ord('o1')]));
      prisma.orderTicket.count.mockResolvedValue(1);
      const res = await service.pickupSellerOrders('riderUser', 'sh1', 's-sellerUser');
      expect(prisma.shipment.updateMany).not.toHaveBeenCalled();
      expect(res.shipmentPickedUp).toBe(false);
    });

    it('doble toque: si ya estaban recogidas responde sin error', async () => {
      prisma.shipment.findUnique.mockResolvedValue(ship([ord('o1', 'sellerUser', { deliveryStatus: 'PICKED_UP' })], { status: 'PICKED_UP' }));
      const res = await service.pickupSellerOrders('riderUser', 'sh1', 's-sellerUser');
      expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
      expect(res).toMatchObject({ shipmentPickedUp: true, pickedUpOrderIds: [] });
    });

    it('otro repartidor no puede recoger', async () => {
      prisma.shipment.findUnique.mockResolvedValue(ship([ord('o1')], { pickupDeliveryId: 'otro' }));
      await expect(service.pickupSellerOrders('riderUser', 'sh1', 's-sellerUser')).rejects.toThrow(ForbiddenException);
    });

    it('tienda sin pedidos pagados en el envío → 400', async () => {
      prisma.shipment.findUnique.mockResolvedValue(ship([]));
      await expect(service.pickupSellerOrders('riderUser', 'sh1', 's-x')).rejects.toThrow('Esta tienda no tiene pedidos pagados en el envío');
    });

    it('ruta estándar: cada paquete pasa por su parada', async () => {
      prisma.shipment.findUnique.mockResolvedValue(ship([ord('o1', 'sellerUser', { pickupStopId: 'st1' }), ord('o2', 'sellerUser', { pickupStopId: 'st1' })]));
      await service.pickupSellerOrders('riderUser', 'sh1', 's-sellerUser');
      expect(runs.pickupPackage).toHaveBeenCalledTimes(2);
      expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('salida', () => {
    it('local: PICKED_UP → IN_TRANSIT', async () => {
      prisma.shipment.findUnique
        .mockResolvedValueOnce({ id: 'sh1', status: 'PICKED_UP', isIntercity: false, pickupDeliveryId: 'r1' })
        .mockResolvedValue({ buyer: { userId: 'buyerUser' } });
      await service.startTransit('riderUser', 'sh1');
      expect(prisma.shipment.updateMany).toHaveBeenCalledWith({ where: { id: 'sh1', status: 'PICKED_UP' }, data: { status: 'IN_TRANSIT' } });
    });

    it('interciudad: se despacha al transporte con los datos de la encomienda', async () => {
      prisma.shipment.findUnique
        .mockResolvedValueOnce({ id: 'sh1', status: 'PICKED_UP', isIntercity: true, pickupDeliveryId: 'r1' })
        .mockResolvedValue({ buyer: { userId: 'buyerUser' } });
      await service.dispatchToCarrier('riderUser', 'sh1', { carrierName: 'Trans Copacabana', carrierTrackingCode: 'G-1' });
      expect(prisma.shipment.updateMany).toHaveBeenCalledWith({
        where: { id: 'sh1', status: 'PICKED_UP' },
        data: expect.objectContaining({ status: 'WITH_CARRIER', carrierName: 'Trans Copacabana', carrierTrackingCode: 'G-1' }),
      });
    });

    it('un envío interciudad no puede ir directo al comprador', async () => {
      prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'PICKED_UP', isIntercity: true, pickupDeliveryId: 'r1' });
      await expect(service.startTransit('riderUser', 'sh1')).rejects.toThrow('Un envío interciudad se despacha por transporte');
    });
  });

  describe('entrega con PIN (dispara el escrow)', () => {
    const inTransit = (over: any = {}) => ({
      id: 'sh1', status: 'IN_TRANSIT', isIntercity: false, dropoffDeliveryId: 'r1', codeAttempts: 0,
      deliveryCodeEnc: encryptDeterministic('482913'), ...over,
    });

    it('PIN correcto: envío y órdenes pagadas → DELIVERED con plazo de 24 h', async () => {
      prisma.shipment.findUnique.mockResolvedValueOnce(inTransit()).mockResolvedValue({ buyer: { userId: 'buyerUser' } });
      const before = Date.now();

      const res: any = await service.deliver('riderUser', 'sh1', { code: '482913' });

      // Solo el repartidor asignado puede cerrar la entrega (también aplica al QR)
      expect(prisma.shipment.updateMany).toHaveBeenCalledWith({
        where: { id: 'sh1', status: 'IN_TRANSIT', dropoffDeliveryId: 'r1' },
        data: expect.objectContaining({ status: 'DELIVERED' }),
      });
      expect(runs.onShipmentDelivered).toHaveBeenCalledWith('sh1');
      const orderUpdate = prisma.orderTicket.updateMany.mock.calls[0][0];
      expect(orderUpdate.where).toEqual({ shipmentId: 'sh1', paymentStatus: 'HELD_IN_ESCROW' });
      expect(orderUpdate.data.deliveryStatus).toBe('DELIVERED');
      const hours = (orderUpdate.data.confirmationDeadline.getTime() - before) / 3_600_000;
      expect(hours).toBeGreaterThan(23.99);
      expect(hours).toBeLessThan(24.01);
      expect(res.confirmationDeadline).toEqual(orderUpdate.data.confirmationDeadline);
    });

    it('PIN incorrecto: consume un intento de forma atómica, NO entrega y avisa cuántos quedan', async () => {
      prisma.shipment.findUnique.mockResolvedValueOnce(inTransit({ codeAttempts: 1 })).mockResolvedValueOnce({ codeAttempts: 2 });

      await expect(service.deliver('riderUser', 'sh1', { code: '000000' })).rejects.toThrow('PIN incorrecto. Intentos restantes: 3');
      expect(prisma.shipment.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.shipment.updateMany).toHaveBeenCalledWith({
        where: { id: 'sh1', codeAttempts: { lt: 5 } },
        data: { codeAttempts: { increment: 1 } },
      });
      expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
    });

    it('sin intentos disponibles (también con peticiones en paralelo) el PIN queda bloqueado aunque sea correcto', async () => {
      prisma.shipment.findUnique.mockResolvedValue(inTransit({ codeAttempts: 4 }));
      prisma.shipment.updateMany.mockResolvedValueOnce({ count: 0 }); // otra petición consumió el último intento
      await expect(service.deliver('riderUser', 'sh1', { code: '482913' })).rejects.toThrow('PIN bloqueado');
      expect(prisma.shipment.updateMany).toHaveBeenCalledTimes(1); // nunca llega a marcar DELIVERED
      expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
    });

    it('solo el repartidor de destino entrega', async () => {
      prisma.shipment.findUnique.mockResolvedValue(inTransit({ dropoffDeliveryId: 'otro' }));
      await expect(service.deliver('riderUser', 'sh1', { code: '482913' })).rejects.toThrow(ForbiddenException);
    });

    it('no se entrega un envío que aún no salió', async () => {
      prisma.shipment.findUnique.mockResolvedValue(inTransit({ status: 'PICKED_UP' }));
      await expect(service.deliver('riderUser', 'sh1', { code: '482913' })).rejects.toThrow('No se puede pasar el envío de PICKED_UP a DELIVERED');
    });
  });

  describe('entrega fallida', () => {
    it('envío → FAILED_DELIVERY, órdenes pagadas → DISPUTED y un ticket por orden a nombre del comprador', async () => {
      prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'IN_TRANSIT', isIntercity: false, dropoffDeliveryId: 'r1', buyer: { userId: 'buyerUser' } });
      prisma.orderTicket.findMany.mockResolvedValue([{ id: 'o1' }, { id: 'o2' }]);

      await service.fail('riderUser', 'sh1', { reason: 'Nadie en el domicilio' });

      expect(prisma.shipment.updateMany).toHaveBeenCalledWith({
        where: { id: 'sh1', status: 'IN_TRANSIT' },
        data: { status: 'FAILED_DELIVERY', failedReason: 'Nadie en el domicilio' },
      });
      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { shipmentId: 'sh1', paymentStatus: 'HELD_IN_ESCROW' },
        data: { deliveryStatus: 'FAILED_DELIVERY', paymentStatus: 'DISPUTED' },
      });
      expect(prisma.supportTicket.create).toHaveBeenCalledTimes(2);
      expect(prisma.supportTicket.create.mock.calls[0][0].data).toEqual(
        expect.objectContaining({ creatorId: 'buyerUser', entityType: 'ORDER', relatedEntityId: 'o1' }),
      );
    });
  });

  describe('depósito y repartidores por tipo', () => {
    it('entrega con QR: mismo cierre que el PIN (DELIVERED + 24 h) sin pedir PIN', async () => {
      prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'IN_TRANSIT', isIntercity: false, dropoffDeliveryId: 'r1', buyer: { userId: 'b' } });
      const res: any = await service.deliverWithQr('riderUser', 'sh1', { lat: -16.5, lng: -68.1 });
      expect(res.method).toBe('QR');
      expect(prisma.shipment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'sh1', status: 'IN_TRANSIT', dropoffDeliveryId: 'r1' } }));
      const orderUpdate = prisma.orderTicket.updateMany.mock.calls[0][0];
      expect(orderUpdate.data.deliveryStatus).toBe('DELIVERED');
      expect(orderUpdate.data.confirmationDeadline).toBeInstanceOf(Date);
    });

    it('entrega con QR de un envío ajeno: 403 sin tocar el escrow', async () => {
      prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'IN_TRANSIT', isIntercity: false, dropoffDeliveryId: 'otro' });
      await expect(service.deliverWithQr('riderUser', 'sh1')).rejects.toThrow('Este envío no está asignado a ti');
      expect(prisma.orderTicket.updateMany).not.toHaveBeenCalled();
    });

    it('PIN y QR sobre el mismo envío no entregan dos veces: el segundo no encuentra IN_TRANSIT', async () => {
      prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'IN_TRANSIT', isIntercity: false, dropoffDeliveryId: 'r1', codeAttempts: 0, deliveryCodeEnc: encryptDeterministic('111111'), buyer: { userId: 'b' } });
      prisma.shipment.updateMany
        .mockResolvedValueOnce({ count: 1 }) // intento de PIN
        .mockResolvedValueOnce({ count: 1 }) // entrega por PIN
        .mockResolvedValueOnce({ count: 0 }); // entrega por QR: ya no está IN_TRANSIT
      await service.deliver('riderUser', 'sh1', { code: '111111' });
      await expect(service.deliverWithQr('riderUser', 'sh1')).rejects.toThrow('El estado del envío cambió concurrentemente');
      const deadlines = prisma.orderTicket.updateMany.mock.calls.filter((c: any) => c[0].data?.confirmationDeadline);
      expect(deadlines).toHaveLength(1);
    });

    it('envío estándar interciudad con depósito: lo despacha el depósito, no el repartidor', async () => {
      prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'PICKED_UP', isIntercity: true, pickupDeliveryId: 'r1', originWarehouseId: 'w1' });
      await expect(service.dispatchToCarrier('riderUser', 'sh1', { carrierName: 'Bus' } as any)).rejects.toThrow('Este envío lo despacha el depósito al transporte');
    });
  });
});
