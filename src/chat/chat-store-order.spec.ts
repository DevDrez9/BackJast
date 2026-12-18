import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ChatService, MSG_NOT_ORDER_STORE, MSG_ORDER_NOT_PAID } from './chat.service';

describe('ChatService — la tienda abre el chat desde una orden', () => {
  let prisma: any;
  let realtime: any;
  let service: ChatService;
  const order = (over: any = {}) => ({
    id: 'o1',
    paymentStatus: 'HELD_IN_ESCROW',
    productId: 'p1',
    product: { sellerId: 's1' },
    buyer: { id: 'b1', userId: 'buyerUser', deletedAt: null },
    ...over,
  });

  beforeEach(() => {
    prisma = {
      orderTicket: { findUnique: jest.fn().mockResolvedValue(order()) },
      sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 's1', userId: 'owner', deletedAt: null }) },
      storeStaff: { findUnique: jest.fn().mockResolvedValue(null) },
      chatSession: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'c1', ...data })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma.$transaction = jest.fn((callback) => callback(prisma));
    realtime = { emitToUser: jest.fn(), emitToStore: jest.fn() };
    service = new ChatService(prisma, undefined, realtime);
  });

  it('dueño: crea la sesión vinculada a la orden y avisa al comprador', async () => {
    const res: any = await service.createSessionForStoreOrder('owner', 'o1');
    expect(prisma.chatSession.create).toHaveBeenCalledWith({
      include: expect.objectContaining({ buyer: expect.any(Object), seller: expect.any(Object) }),
      data: { buyerId: 'b1', sellerId: 's1', productId: 'p1', orderId: 'o1', stage: 'VENTA_CONCLUIDA' },
    });
    expect(res).toMatchObject({ id: 'c1', isNew: true, autoReply: null });
    expect(realtime.emitToUser).toHaveBeenCalledWith('buyerUser', 'newChatSession', expect.objectContaining({ id: 'c1' }));
  });

  it('encargado activo de la tienda también puede', async () => {
    prisma.sellerProfile.findUnique.mockResolvedValue(null);
    prisma.storeStaff.findUnique.mockResolvedValue({ sellerId: 's1', isActive: true, seller: { deletedAt: null } });
    await expect(service.createSessionForStoreOrder('staff', 'o1')).resolves.toMatchObject({ isNew: true });
  });

  it('otra tienda o el comprador: 403', async () => {
    prisma.sellerProfile.findUnique.mockResolvedValue({ id: 'otra', userId: 'x', deletedAt: null });
    await expect(service.createSessionForStoreOrder('x', 'o1')).rejects.toThrow(ForbiddenException);
    prisma.sellerProfile.findUnique.mockResolvedValue(null);
    await expect(service.createSessionForStoreOrder('buyerUser', 'o1')).rejects.toThrow(MSG_NOT_ORDER_STORE);
  });

  it('orden sin pagar: 400; orden inexistente: 404', async () => {
    prisma.orderTicket.findUnique.mockResolvedValue(order({ paymentStatus: 'AWAITING_QR' }));
    await expect(service.createSessionForStoreOrder('owner', 'o1')).rejects.toThrow(MSG_ORDER_NOT_PAID);
    prisma.orderTicket.findUnique.mockResolvedValue(null);
    await expect(service.createSessionForStoreOrder('owner', 'o1')).rejects.toThrow(NotFoundException);
  });

  it('si ya existe la conversación (comprador + tienda + producto) la devuelve y la vincula a la orden', async () => {
    prisma.chatSession.findFirst.mockResolvedValue({ id: 'c0', orderId: null });
    const res: any = await service.createSessionForStoreOrder('owner', 'o1');
    expect(prisma.chatSession.create).not.toHaveBeenCalled();
    expect(prisma.chatSession.updateMany).toHaveBeenCalledWith({ where: expect.objectContaining({ id: 'c0', orderId: null }), data: { orderId: 'o1' } });
    expect(res).toMatchObject({ id: 'c0', orderId: 'o1', isNew: false });
    expect(realtime.emitToUser).not.toHaveBeenCalled();
  });

  it('comprador dado de baja: 400', async () => {
    prisma.orderTicket.findUnique.mockResolvedValue(order({ buyer: { id: 'b1', userId: 'u', deletedAt: new Date() } }));
    await expect(service.createSessionForStoreOrder('owner', 'o1')).rejects.toThrow(BadRequestException);
  });
});
