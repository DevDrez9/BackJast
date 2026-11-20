import { NotFoundException } from '@nestjs/common';
import { AdminOrdersService } from './admin-orders.service';

describe('AdminOrdersService (GET /admin/orders)', () => {
  let prisma: any;
  let service: AdminOrdersService;
  const row = {
    id: '98440abc-1111-2222-3333-444455556666',
    product: { id: 'p1', title: 'Polera', imageUrls: ['http://x/1.webp'], status: 'ACTIVE', seller: { id: 's1', storeName: 'Tienda', logoUrl: null, user: { email: 't@x.com', phone: '+59170000001' } } },
    buyer: { id: 'b1', userId: 'u1', user: { email: 'c@x.com', phone: '+59170000003', displayName: null } },
  };

  beforeEach(() => {
    prisma = {
      orderTicket: { count: jest.fn().mockResolvedValue(1), findMany: jest.fn().mockResolvedValue([row]), findUnique: jest.fn() },
      supportTicket: { findMany: jest.fn().mockResolvedValue([{ id: 't1', relatedEntityId: row.id }]) },
      $transaction: jest.fn((ops: any[]) => Promise.all(ops)),
    };
    service = new AdminOrdersService(prisma);
  });

  const whereOf = () => prisma.orderTicket.findMany.mock.calls[0][0].where;

  it('normaliza el código que ve el usuario (#JST-…)', () => {
    expect(AdminOrdersService.normalizeCode('#JST-98440')).toBe('98440');
    expect(AdminOrdersService.normalizeCode('jst98440')).toBe('98440');
    expect(AdminOrdersService.normalizeCode(' 98440abc ')).toBe('98440abc');
  });

  it('busca por comienzo del id de la orden, del pago o del envío', async () => {
    const res: any = await service.search({ q: '#JST-98440' });
    const or = whereOf().AND[1].OR;
    expect(or).toEqual(expect.arrayContaining([{ id: { startsWith: '98440' } }, { paymentIntentId: { startsWith: '98440' } }, { shipmentId: { startsWith: '98440' } }]));
    expect(res.data[0]).toMatchObject({
      id: row.id,
      product: { title: 'Polera', imageUrl: 'http://x/1.webp' },
      seller: { storeName: 'Tienda', email: 't@x.com' },
      buyer: { email: 'c@x.com', displayName: 'C' },
      openTicketId: 't1',
    });
    expect(res).toMatchObject({ total: 1, page: 1, limit: 20 });
  });

  it('id completo: coincidencia exacta', async () => {
    await service.search({ q: row.id.toUpperCase() });
    expect(whereOf().AND[1].OR).toEqual(expect.arrayContaining([{ id: row.id }]));
  });

  it('por correo o celular del comprador o de la tienda', async () => {
    await service.search({ q: 'c@x.com' });
    expect(JSON.stringify(whereOf())).toContain('"email":{"contains":"c@x.com","mode":"insensitive"}');
    prisma.orderTicket.findMany.mockClear();
    await service.search({ q: '+591 70000003' });
    expect(JSON.stringify(whereOf())).toContain('"phone":{"contains":"59170000003"}');
  });

  it('aplica filtros y paginación; texto irreconocible no devuelve todo', async () => {
    await service.search({ status: 'DELIVERED' as any, paymentStatus: 'DISPUTED' as any, sellerId: 's1', buyerId: 'u1', from: '2026-10-01', to: '2026-10-15', page: 2, limit: 10 });
    const args = prisma.orderTicket.findMany.mock.calls[0][0];
    expect(args.skip).toBe(10);
    expect(args.take).toBe(10);
    expect(args.where.AND).toEqual(
      expect.arrayContaining([
        { deliveryStatus: 'DELIVERED' },
        { paymentStatus: 'DISPUTED' },
        { product: { sellerId: 's1' } },
        { OR: [{ buyerId: 'u1' }, { buyer: { userId: 'u1' } }] },
      ]),
    );
    prisma.orderTicket.findMany.mockClear();
    await service.search({ q: '#!' });
    expect(whereOf().AND[1]).toEqual({ id: '__sin_resultados__' });
  });

  it('detalle: 404 si no existe; sin QR ni proveedor', async () => {
    prisma.orderTicket.findUnique.mockResolvedValue(null);
    await expect(service.detail('x')).rejects.toThrow(NotFoundException);
    prisma.orderTicket.findUnique.mockResolvedValue({
      id: 'o1',
      product: { id: 'p1' },
      buyer: { id: 'b1', userId: 'u1', user: { email: 'c@x.com', displayName: 'C' } },
      shipment: { id: 'sh1', deliveryCodeEnc: 'secreto', pickupDelivery: null, dropoffDelivery: null },
      paymentIntent: { id: 'pi1', qrCodeUrl: 'qr', providerRef: 'ref', status: 'PAID' },
      readyBy: null,
    });
    prisma.supportTicket.findMany.mockResolvedValue([{ id: 't1' }]);
    const d: any = await service.detail('o1');
    expect(d.paymentIntent).toEqual({ id: 'pi1', status: 'PAID' });
    expect(d.shipment.deliveryCodeEnc).toBeUndefined();
    expect(d.tickets).toEqual([{ id: 't1' }]);
  });
});
