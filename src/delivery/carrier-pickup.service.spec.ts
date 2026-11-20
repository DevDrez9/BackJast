import { CarrierPickupService } from './carrier-pickup.service';

/** 19-11: ciudades sin delivery: el comprador recoge en la transportadora asociada. */
describe('CarrierPickupService', () => {
  let prisma: any;
  let custody: any;
  let notifications: any;
  let service: CarrierPickupService;
  const shipment = { id: 'sh1', status: 'AT_DEST_CITY', isIntercity: true, carrierPickup: true, buyer: { userId: 'buyer1' } };

  beforeEach(() => {
    prisma = {
      shipment: { findUnique: jest.fn().mockResolvedValue(shipment), findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      orderTicket: { findMany: jest.fn().mockResolvedValue([{ id: 'o1', product: { seller: { userId: 'seller1' } } }]), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (fn: any) => fn(prisma));
    custody = { record: jest.fn() };
    notifications = { createNotification: jest.fn() };
    service = new CarrierPickupService(prisma, notifications, custody);
  });

  it('el comprador confirma que lo recogió: DELIVERED y corren las 24 h', async () => {
    const r = await service.buyerCollected('buyer1', 'sh1');
    expect(r.status).toBe('DELIVERED');
    expect(prisma.shipment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'sh1', status: 'AT_DEST_CITY', carrierPickup: true }) }));
    expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ deliveryStatus: 'DELIVERED' }) }));
    expect(custody.record).toHaveBeenCalledWith(expect.objectContaining({ type: 'DELIVERED', orderId: 'o1', method: 'MANUAL' }), prisma);
  });

  it('otro usuario no puede confirmarlo', async () => {
    await expect(service.buyerCollected('otro', 'sh1')).rejects.toThrow('Este envío no es tuyo');
  });

  it('solo envíos a transportadora que ya llegaron a la oficina', async () => {
    prisma.shipment.findUnique.mockResolvedValueOnce({ ...shipment, carrierPickup: false });
    await expect(service.buyerCollected('buyer1', 'sh1')).rejects.toThrow('Este envío se entrega a domicilio con PIN o QR');
    prisma.shipment.findUnique.mockResolvedValueOnce({ ...shipment, status: 'WITH_CARRIER' });
    await expect(service.buyerCollected('buyer1', 'sh1')).rejects.toThrow('El envío todavía no llegó a la oficina de la transportadora');
  });

  it('se da por recogido solo pasado el plazo y sin disputa', async () => {
    prisma.shipment.findMany.mockResolvedValue([shipment]);
    await expect(service.autoConfirm(new Date('2026-11-25T12:00:00Z'))).resolves.toBe(1);
    expect(prisma.shipment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ carrierPickup: true, orders: { none: { paymentStatus: 'DISPUTED' } } }) }));
  });
});
