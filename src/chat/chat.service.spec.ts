import { Prisma } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { ChatService } from './chat.service';
import { PrismaService } from '../prisma/prisma.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';

describe('ChatService', () => {
  let service: ChatService;
  let prisma: any;

  beforeEach(async () => {
    const prismaMock: any = {
      userBlock: { findFirst: jest.fn().mockResolvedValue(null) },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      chatSession: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        groupBy: jest.fn(),
      },
      supportTicket: { findFirst: jest.fn().mockResolvedValue(null) },
      buyerProfile: { findUnique: jest.fn() },
      product: { findUnique: jest.fn() },
      message: { create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn() },
      user: { update: jest.fn(), updateMany: jest.fn() },
      // Sin tienda/encargado por defecto: el usuario no es staff
      sellerProfile: { findUnique: jest.fn().mockImplementation(async ({ where }) => where.id ? { id: where.id } : null) },
      storeStaff: { findUnique: jest.fn().mockResolvedValue(null) },
      staffResponseStat: { upsert: jest.fn() },
      buyerAddress: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    // saveMessage corre sus mutaciones dentro de $transaction; el mock
    // simplemente ejecuta el callback pasándole el mismo objeto mockeado,
    // así los asserts sobre prisma.user.update / message.create / etc.
    // siguen funcionando igual que si no hubiera transacción de por medio.
    prismaMock.$transaction = jest.fn((callback: any) => callback(prismaMock));
    prismaMock.$queryRaw = jest.fn().mockResolvedValue([]);
    prismaMock.$executeRaw = jest.fn().mockResolvedValue(1);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    service = module.get<ChatService>(ChatService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  it.each([['buyer', 'BUYER'], ['owner', 'SELLER'], ['staff', 'STAFF']])('video de %s conserva el texto en historial y bandeja', async (sender, kind) => {
    const session = { id: 'chat', sellerId: 'store', seller: { userId: 'owner' }, buyer: { userId: 'buyer' } };
    prisma.chatSession.findUnique.mockResolvedValue(session);
    prisma.storeStaff.findUnique.mockResolvedValue({ sellerId: 'store', isActive: true });
    prisma.chatVideo = { updateMany: jest.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 }) };
    prisma.message.create.mockImplementation(({ data }) => ({ id: 'message', ...data }));
    const meta = { type: 'video' as const, videoId: 'v', url: 'https://example.com/media/v/12345678.mp4', posterUrl: 'poster', width: 1, height: 2, durationMs: 4500 };
    const { message } = await service.saveVideo('chat', sender, meta);
    const expected = { kind, content: 'Video: ' + meta.url, meta };
    expect(message).toMatchObject({ ...expected, showDisclaimer: false });
    prisma.message.findMany.mockResolvedValue([message]);
    expect(await service.getSessionMessages('chat', sender)).toMatchObject([expected]);
    prisma.chatSession.findMany.mockResolvedValue([{ ...session, buyer: { userId: 'buyer', user: { displayName: 'Cliente' } }, messages: [message] }]);
    const [inbox] = await service.getUserSessions('buyer', { role: 'buyer' });
    expect(inbox.lastMessage).toMatchObject(expected);
    await expect(service.saveVideo('chat', sender, meta)).rejects.toThrow();
    expect(prisma.message.create).toHaveBeenCalledTimes(1);
  });

  describe('comprobante de pago', () => {
    const base = 'https://cdn.example.com/media';
    const imageUrl = base + '/uploads/chat/proof.webp';
    const session = { id: 'chat', sellerId: 'store', seller: { userId: 'owner' }, buyer: { userId: 'buyer' } };

    beforeEach(() => {
      jest.replaceProperty(process, 'env', { ...process.env, STORAGE_PUBLIC_URL: base + '/' });
      prisma.chatSession.findUnique.mockResolvedValue(session);
      prisma.message.create.mockImplementation(({ data }) => ({ id: 'message', ...data }));
    });
    afterEach(() => jest.restoreAllMocks());

    it.each([imageUrl, base + '/chat/proof.webp'])('guarda el comprobante del comprador sin filtrar el texto (%s)', async (url) => {
      const filter = jest.spyOn(service, 'filterContent');
      await expect(service.sendPaymentProof('chat', 'buyer', url)).resolves.toMatchObject({
        message: { kind: 'PAYMENT_PROOF', senderId: 'buyer', content: 'Comprobante de pago', meta: { imageUrl: url }, showDisclaimer: false },
        recipientUserId: 'owner',
        participant: 'BUYER',
      });
      expect(filter).not.toHaveBeenCalled();
    });

    it.each(['owner', 'staff', 'other'])('rechaza a %s con 403', async (userId) => {
      if (userId === 'staff') prisma.storeStaff.findUnique.mockResolvedValue({ sellerId: 'store', isActive: true });
      await expect(service.sendPaymentProof('chat', userId, imageUrl)).rejects.toMatchObject({
        status: 403, message: 'Solo el comprador puede enviar el comprobante',
      });
      expect(prisma.message.create).not.toHaveBeenCalled();
    });

    it.each([
      'https://cdn.example.com.evil.example/media/uploads/chat/proof.webp',
      'https://cdn.example.com/uploads/chat/proof.webp',
      base + '/uploads/products/proof.webp',
      imageUrl.replace('https:', 'http:'),
    ])('rechaza una URL ajena a las subidas del chat (%s)', async (url) => {
      await expect(service.sendPaymentProof('chat', 'buyer', url)).rejects.toMatchObject({
        status: 400, message: 'La imagen del comprobante no es válida',
      });
      expect(prisma.message.create).not.toHaveBeenCalled();
    });

    it('incluye PAYMENT_PROOF en los no leídos de la tienda', async () => {
      prisma.chatSession.findMany.mockResolvedValue([session]);
      prisma.$queryRaw.mockResolvedValue([{ id: 'chat', count: 1 }]);
      await expect(service.getUnreadSummary('owner')).resolves.toEqual({ conversations: 1, messages: 1 });
      expect(prisma.$queryRaw.mock.calls[0]).toContainEqual(expect.objectContaining({ values: ['BUYER', 'PAYMENT_PROOF'] }));
    });
  });

  describe('QR de cobro y confirmación manual', () => {
    const imageUrl = 'https://images.example.com/qr.webp';
    const now = new Date('2026-12-09T12:00:00.000Z');
    const expiresAt = new Date('2026-12-10T12:00:00.000Z');
    const session = {
      id: 'chat',
      sellerId: 'store',
      orderId: null,
      stage: 'POR_CONCRETAR',
      seller: { userId: 'owner', paymentQrUrl: imageUrl, paymentQrExpiresAt: expiresAt },
      buyer: { userId: 'buyer' },
    };

    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(now);
      prisma.chatSession.findUnique.mockResolvedValue(session);
      prisma.message.create.mockImplementation(({ data }) => ({ id: 'message', ...data }));
    });

    afterEach(() => jest.useRealTimers());

    it.each([
      [null, null, 'Primero sube tu QR de cobro'],
      [imageUrl, now, 'Tu QR de cobro venció, sube uno nuevo'],
    ])('devuelve 409 para un QR ausente o vencido', async (paymentQrUrl, paymentQrExpiresAt, message) => {
      prisma.chatSession.findUnique.mockResolvedValue({
        ...session,
        seller: { userId: 'owner', paymentQrUrl, paymentQrExpiresAt },
      });
      await expect(service.sendPaymentQr('chat', 'owner')).rejects.toMatchObject({ status: 409, message });
      expect(prisma.message.create).not.toHaveBeenCalled();
    });

    it('marca pagado un chat sin orden y no duplica el mensaje al repetir', async () => {
      const notify=jest.fn().mockResolvedValue(undefined);
      service=new ChatService(prisma,undefined,undefined,{createNotification:notify} as never);
      const concluded = { ...session, stage: 'VENTA_CONCLUIDA' };
      prisma.chatSession.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.chatSession.findUnique.mockResolvedValueOnce({...session,product:{title:"Polera"},seller:{...session.seller,storeName:"Moda"}}).mockResolvedValue(concluded);
      jest.spyOn(service, 'getSessionDetail').mockResolvedValue(concluded);

      await expect(service.markPaid('chat', 'owner')).resolves.toMatchObject({ stage: 'VENTA_CONCLUIDA', orderId: null });
      await expect(service.markPaid('chat', 'owner')).resolves.toMatchObject({ stage: 'VENTA_CONCLUIDA', orderId: null });
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith('buyer','Compra realizada','Compraste Polera en Moda.','CHAT','/chat/chat');
      expect(prisma.message.create).toHaveBeenCalledTimes(1);
      expect(prisma.message.create).toHaveBeenCalledWith({
        include: expect.objectContaining({ chatSession: expect.any(Object) }),
        data: { chatSessionId: 'chat', kind: 'SYSTEM', content: 'La tienda marcó este pedido como pagado. Ya puedes dejar tu reseña.',meta:{type:'review_request'} },
      });
    });

    it('devuelve 409 si el chat está cerrado por disputa', async () => {
      prisma.chatSession.findUnique.mockResolvedValue({ ...session, stage: 'CERRADO_DISPUTA' });
      await expect(service.markPaid('chat', 'owner')).rejects.toMatchObject({ status: 409 });
      expect(prisma.message.create).not.toHaveBeenCalled();
    });

    it.each([null, now])('guarda solo el texto con un QR ausente o vencido', async (paymentQrExpiresAt) => {
      prisma.sellerProfile.findUnique.mockResolvedValue({ paymentQrUrl: paymentQrExpiresAt ? imageUrl : null, paymentQrExpiresAt });
      const result = await service.saveMessage('chat', 'buyer', 'Quiero uno', undefined, true);
      expect(result.automaticPaymentQr).toBeNull();
      expect(prisma.message.create).toHaveBeenCalledTimes(1);
    });

    it('envía el QR vigente y espera diez minutos para volver a enviarlo', async () => {
      prisma.sellerProfile.findUnique.mockResolvedValue(session.seller);
      prisma.message.findFirst.mockImplementation(({ where }) =>
        now > where.createdAt.gt ? { id: 'recent-qr' } : null,
      );
      prisma.message.findFirst.mockResolvedValueOnce(null);

      const claim = () => service.saveMessage('chat', 'buyer', 'Quiero uno', undefined, true);
      await expect(claim()).resolves.toMatchObject({
        message: { kind: 'BUYER' },
        automaticPaymentQr: {
          recipientUserId: 'buyer',
          message: { kind: 'PAYMENT_QR', content: 'QR de pago', senderId: null, meta: { imageUrl, expiresAt: expiresAt.toISOString() } },
        },
      });
      expect(prisma.message.findFirst).toHaveBeenCalledWith({
        where: { chatSessionId: 'chat', kind: 'PAYMENT_QR', senderId: null, createdAt: { gt: new Date(now.getTime() - 600_000) } },
        select: { id: true },
      });
      jest.setSystemTime(now.getTime() + 599_999);
      await expect(claim()).resolves.toMatchObject({ automaticPaymentQr: null });
      jest.setSystemTime(now.getTime() + 600_000);
      await expect(claim()).resolves.toMatchObject({ automaticPaymentQr: { message: { kind: 'PAYMENT_QR' } } });
      expect(prisma.message.create).toHaveBeenCalledTimes(5);
    });
  });

  it.each([
    ['buyer-user', 'seller-user'],
    ['seller-user', 'buyer-user'],
  ])('rechaza mensajes de %s cuando existe un bloqueo con %s', async (senderId, recipientId) => {
    prisma.chatSession.findUnique.mockResolvedValue({
      id: 'chat', buyer: { userId: 'buyer-user' }, seller: { userId: 'seller-user' },
    });
    prisma.userBlock.findFirst.mockResolvedValue({ id: 'block' });

    await expect(service.saveMessage('chat', senderId, 'Hola')).rejects.toMatchObject({
      status: 403, message: 'No puedes enviar mensajes a este usuario',
    });
    expect(prisma.userBlock.findFirst).toHaveBeenCalledWith({
      where: { OR: [
        { blockerId: senderId, blockedId: { in: [recipientId] } },
        { blockedId: senderId, blockerId: { in: [recipientId] } },
      ] },
      select: { id: true },
    });
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  describe('filtro de contactos', () => {
    it.each(['https://t.me/tienda', 'hola@example.com'])(
      'tapa %s y conserva el resto del mensaje',
      (contact) => expect(service.filterContent('Contacto: ' + contact)).toBe('Contacto: •••'),
    );

    it.each(['7123456', '7-1-2-3-4-5-6-7', '+591 7123.4567', 'siete uno dos tres cuatro cinco seis siete', 'wa.me/71234567', 'https://api.whatsapp.com/send?phone=59171234567', 'llámame al', 'mi número'])(
      'conserva %s y filtra otro enlace en el mismo mensaje',
      (contact) => expect(service.filterContent(contact + ' y https://t.me/tienda')).toBe(contact + ' y •••'),
    );

    it.each(['Hola.cuanto cuesta', 'Mira https://buyjastsell.app/p/1', 'qué estúpido', 'Av. 6 de Agosto #1234, zona 16 de Julio', 'Bs 1.200.500', '50 Bs, 2 unidades, talla 42', 'Bs 1.200.500 2 unidades', '21-11-2026 12:30', '21/11/2026', '2026.11.21'])(
      'permite %s sin strike',
      (message) => expect(service.isMessageFlagged(message)).toBe(false),
    );

    it('reactiva únicamente las suspensiones vencidas', async () => {
      await service.reactivateExpiredSuspensions();
      expect(prisma.user.updateMany).toHaveBeenCalledWith({
        where: { status: 'SUSPENDED', suspendedUntil: { lte: expect.any(Date) } },
        data: { status: 'ACTIVE', suspendedUntil: null },
      });
    });
  });

  describe('getOrCreateSession', () => {
    it('recupera el chat activo creado concurrentemente', async () => {
      prisma.chatSession.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'session1' });
      prisma.chatSession.create.mockRejectedValue({ code: 'P2002' });
      await expect(service.getOrCreateSession('buyer1', 'seller1', 'prod1')).resolves.toEqual({ id: 'session1' });
      expect(prisma.chatSession.findFirst).toHaveBeenCalledWith({
        include: expect.objectContaining({ buyer: expect.any(Object), seller: expect.any(Object) }),
        where: { buyerId: 'buyer1', sellerId: 'seller1', productId: 'prod1', stage: { in: ['CONSULTA_NUEVA', 'POR_CONCRETAR'] } },
      });
    });
  });

  describe('createSessionForBuyer', () => {
    it('rechaza si el usuario no tiene perfil de comprador', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue(null);

      await expect(service.createSessionForBuyer('user1', 'prod1')).rejects.toThrow(BadRequestException);
    });

    it('rechaza si el comprador intenta chatear con su propio producto', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1', userId: 'user1' });
      prisma.product.findUnique.mockResolvedValue({
        id: 'prod1', sellerId: 'seller1', seller: { userId: 'user1' },
      });

      await expect(service.createSessionForBuyer('user1', 'prod1')).rejects.toThrow(BadRequestException);
    });

    it('rechaza si el vendedor del producto fue dado de baja (soft delete)', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1', userId: 'user1' });
      prisma.product.findUnique.mockResolvedValue({
        id: 'prod1', sellerId: 'seller1', seller: { userId: 'otherUser', deletedAt: new Date() },
      });

      await expect(service.createSessionForBuyer('user1', 'prod1')).rejects.toThrow(BadRequestException);
      expect(prisma.chatSession.create).not.toHaveBeenCalled();
    });

    it.each([
      ['RELEASED_TO_SELLER', 'PAID', false, 'VENTA_CONCLUIDA'],
      ['DISPUTED', 'PAID', false, 'CERRADO_DISPUTA'],
      ['REFUNDED', 'REFUNDED', false, 'VENTA_CONCLUIDA'],
      ['AWAITING_QR', 'EXPIRED', false, 'VENTA_CONCLUIDA'],
      ['REFUNDED', 'CANCELLED', false, 'VENTA_CONCLUIDA'],
      ['REFUNDED', 'EXPIRED', true, null],
      ['AWAITING_QR', 'AWAITING_PAYMENT', false, null],
      ['HELD_IN_ESCROW', 'PAID', false, null],
    ])('trata el chat vinculado a %s con QR %s y tarjeta pendiente %s', async (paymentStatus, intentStatus, hasOffer, stage) => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.product.findUnique.mockResolvedValue({
        id: 'prod1', sellerId: 'seller1', chatGreeting: 'Hola, bienvenido.',
        seller: { userId: 'seller-user' },
      });
      prisma.chatSession.findFirst.mockResolvedValue({ id: 'anterior', orderId: 'orden' });
      prisma.chatSession.updateMany.mockImplementation(async ({ where }) => ({
        count: Number(where.OR ? where.OR.some(({ order, saleOffers }) => {
          const status = order.paymentStatus;
          if (typeof status === 'string' ? status !== paymentStatus : !status.in.includes(paymentStatus)) return false;
          if (order.paymentIntent?.isNot?.status.in.includes(intentStatus)) return false;
          if (order.paymentIntent?.status && !order.paymentIntent.status.in.includes(intentStatus)) return false;
          return !saleOffers || !hasOffer;
        }) : where.order.paymentStatus === paymentStatus),
      }));
      prisma.chatSession.create.mockResolvedValue({ id: 'nuevo' });
      prisma.message.create.mockImplementation(({ data }) => data);

      const result = await service.createSessionForBuyer('buyer-user', 'prod1');
      if (stage) {
        expect(result).toMatchObject({
          id: 'nuevo', isNew: true, autoReply: { content: 'Hola, bienvenido.', chatSessionId: 'nuevo' },
        });
        expect(prisma.chatSession.updateMany).toHaveBeenLastCalledWith({
          where: expect.objectContaining({ id: 'anterior', orderId: 'orden' }), data: { stage },
        });
        expect(prisma.chatSession.updateMany.mock.invocationCallOrder.at(-1)).toBeLessThan(prisma.chatSession.create.mock.invocationCallOrder[0]);
      } else {
        expect(result).toEqual({ id: 'anterior', orderId: 'orden', isNew: false, autoReply: null });
        expect(prisma.chatSession.create).not.toHaveBeenCalled();
        expect(prisma.message.create).not.toHaveBeenCalled();
      }
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('cierra una orden con disputa resuelta aunque el desembolso siga en proceso', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.product.findUnique.mockResolvedValue({ id: 'prod1', sellerId: 'seller1', seller: { userId: 'seller-user' } });
      prisma.chatSession.findFirst.mockResolvedValue({ id: 'anterior', orderId: 'orden' });
      prisma.supportTicket.findFirst.mockResolvedValue({ id: 'resuelto' });
      prisma.chatSession.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
      prisma.chatSession.create.mockResolvedValue({ id: 'nuevo' });

      await expect(service.createSessionForBuyer('buyer-user', 'prod1')).resolves.toMatchObject({ id: 'nuevo', isNew: true });
      expect(prisma.supportTicket.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ entityType: 'ORDER', relatedEntityId: 'orden', status: 'RESOLVED' }),
      }));
      expect(prisma.chatSession.updateMany).toHaveBeenLastCalledWith({
        where: expect.objectContaining({ orderId: 'orden', order: { paymentStatus: { in: expect.arrayContaining(['PROCESSING_PAYOUT']) } } }),
        data: { stage: 'VENTA_CONCLUIDA' },
      });
    });

    it('crea la sesión para un comprador legítimo', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1', userId: 'user1' });
      prisma.product.findUnique.mockResolvedValue({
        id: 'prod1', sellerId: 'seller1', seller: { userId: 'otherUser' },
      });
      prisma.chatSession.findFirst.mockResolvedValue(null);
      prisma.chatSession.create.mockResolvedValue({ id: 'session1' });

      const result = await service.createSessionForBuyer('user1', 'prod1');

      expect(prisma.chatSession.create).toHaveBeenCalled();
      expect(result).toEqual({ id: 'session1', isNew: true, autoReply: null });
    });

    it('si la sesión ya existe la devuelve sin crear otra ni repetir la respuesta automática', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1', userId: 'user1' });
      prisma.product.findUnique.mockResolvedValue({
        id: 'prod1', sellerId: 'seller1', seller: { userId: 'otherUser', autoReplyEnabled: true },
      });
      prisma.chatSession.findFirst.mockResolvedValue({ id: 'session1' });

      const result = await service.createSessionForBuyer('user1', 'prod1');

      expect(prisma.chatSession.create).not.toHaveBeenCalled();
      expect(prisma.message.create).not.toHaveBeenCalled();
      expect(result).toEqual({ id: 'session1', isNew: false, autoReply: null });
    });

    it('sesión nueva con autoReplyEnabled: crea un mensaje AUTO_REPLY con precio, stock y medidas', async () => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1', userId: 'user1' });
      prisma.product.findUnique
        .mockResolvedValueOnce({ id: 'prod1', sellerId: 'seller1', seller: { userId: 'otherUser', autoReplyEnabled: true } })
        .mockResolvedValueOnce({
          sellerId: 'seller1', id: 'prod1', title: 'Polera básica', price: 150, stockAvailable: 8,
          measurements: { unit: 'cm', sizes: { M: { largo: 70, ancho_pecho: 51 } } },
          seller: { storeName: 'Moda X', department: 'LA_PAZ', city: 'La Paz', autoReplyTemplate: null },
          offers: [{ discountType: 'PERCENTAGE', discountValue: 20 }],
        });
      prisma.chatSession.findFirst.mockResolvedValue(null);
      prisma.chatSession.create.mockResolvedValue({ id: 'session1', sellerId: 'seller1' });
      prisma.message.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'm1', ...data }));

      const result: any = await service.createSessionForBuyer('user1', 'prod1');

      const data = prisma.message.create.mock.calls[0][0].data;
      expect(data.kind).toBe('AUTO_REPLY');
      expect(data.senderId).toBeNull();
      expect(data.content).toContain('Polera básica');
      expect(data.content).toContain('Bs 120.00 (antes Bs 150.00)');
      expect(data.content).toContain('M: largo 70, ancho pecho 51');
      expect(result.isNew).toBe(true);
      expect(result.autoReply.id).toBe('m1');
    });
  });

  describe('saludo del producto', () => {
    it.each(['VENTA_CONCLUIDA', 'CERRADO_DISPUTA'])('abre otro chat cuando el anterior está en %s', async (stage) => {
      prisma.buyerProfile.findUnique.mockResolvedValue({ id: 'buyer1' });
      prisma.product.findUnique.mockResolvedValue({
        id: 'prod1', sellerId: 'seller1', chatGreeting: '¡Hola! Coordina la entrega aquí.',
        seller: { userId: 'seller-user', autoReplyEnabled: true },
      });
      prisma.chatSession.findFirst.mockImplementation(({ where }) =>
        where.stage.in.includes(stage) ? { id: 'anterior' } : null,
      );
      prisma.chatSession.create.mockResolvedValue({ id: 'nuevo' });
      prisma.message.create.mockImplementation(({ data }) => data);
      await expect(service.createSessionForBuyer('buyer-user', 'prod1')).resolves.toMatchObject({
        id: 'nuevo', isNew: true, autoReply: {
          chatSessionId: 'nuevo', senderId: null, kind: 'AUTO_REPLY', content: '¡Hola! Coordina la entrega aquí.',
        },
      });
      expect(prisma.product.findUnique).toHaveBeenCalledTimes(1);
    });
  });

  it('adjunta la tarjeta con su estado actual a cada mensaje SALE_OFFER', async () => {
    prisma.message.findMany.mockResolvedValue([{ id: 'message', kind: 'SALE_OFFER', meta: { offerId: 'offer' } }]);
    prisma.saleOffer = { findMany: jest.fn().mockResolvedValue([{
      id: 'offer', product: { id: 'prod1', title: 'Polera', imageUrls: [] }, quantity: 1,
      unitPrice: new Prisma.Decimal(100), serviceFeeAmount: new Prisma.Decimal(2), totalAmount: new Prisma.Decimal(102), status: 'PAID',
    }]) };
    await expect(service.getMessages('session1')).resolves.toMatchObject([
      { id: 'message', offer: { id: 'offer', status: 'PAID', totalAmount: '102.00' } },
    ]);
    expect(prisma.saleOffer.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ['offer'] }, chatSessionId: 'session1' },
    }));
  });

  describe('linkOrderToSession', () => {
    it('setea el orderId si la sesión todavía no tiene uno', async () => {
      prisma.chatSession.findFirst.mockResolvedValue({ id: 'session1', orderId: null });
      prisma.chatSession.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.linkOrderToSession('buyer1', 'seller1', 'prod1', 'order1');

      expect(prisma.chatSession.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: 'session1', orderId: null }),
        data: { orderId: 'order1' },
      });
      expect(result.orderId).toBe('order1');
    });

    it('no sobreescribe el orderId si la sesión ya estaba vinculada a otra orden', async () => {
      prisma.chatSession.findFirst.mockResolvedValue({ id: 'session1', orderId: 'order-anterior' });

      const result = await service.linkOrderToSession('buyer1', 'seller1', 'prod1', 'order-nuevo');

      expect(prisma.chatSession.updateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ orderId: 'order-nuevo' }) }),
      );
      expect(result.orderId).toBe('order-anterior');
    });
  });

  describe('getSessionForUser', () => {
    it('lanza NotFoundException si la sesión no existe', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(null);

      await expect(service.getSessionForUser('session1', 'user1')).rejects.toThrow(NotFoundException);
    });

    it('lanza BadRequestException si el usuario no es comprador ni vendedor de la sesión', async () => {
      prisma.chatSession.findUnique.mockResolvedValue({
        id: 'session1', buyer: { userId: 'buyer-user' }, seller: { userId: 'seller-user' },
      });

      await expect(service.getSessionForUser('session1', 'intruso')).rejects.toThrow(BadRequestException);
    });

    it('permite acceso al comprador y al vendedor de la sesión', async () => {
      prisma.chatSession.findUnique.mockResolvedValue({
        id: 'session1', buyer: { userId: 'buyer-user' }, seller: { userId: 'seller-user' },
      });

      await expect(service.getSessionForUser('session1', 'buyer-user')).resolves.toBeDefined();
      await expect(service.getSessionForUser('session1', 'seller-user')).resolves.toBeDefined();
    });
  });

  describe('saveMessage', () => {
    const session = {
      id: 'session1',
      messageCount: 0,
      stage: 'CONSULTA_NUEVA',
      buyer: { userId: 'buyer-user' },
      seller: { userId: 'seller-user' },
    };

    it('rechaza si el remitente no pertenece a la sesión', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(session);

      await expect(service.saveMessage('session1', 'intruso', 'hola')).rejects.toThrow(BadRequestException);
    });

    it('rechaza un mensaje vacío tras sanitizar', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(session);

      await expect(service.saveMessage('session1', 'buyer-user', '   ')).rejects.toThrow(BadRequestException);
    });

    it('guarda el mensaje y calcula el destinatario correcto (comprador -> vendedor)', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(session);
      prisma.message.create.mockResolvedValue({ id: 'msg1', content: 'hola', flaggedByFilter: false });
      prisma.chatSession.update.mockResolvedValue({});

      const result = await service.saveMessage('session1', 'buyer-user', 'hola, sigue disponible?');

      expect(result.recipientUserId).toBe('seller-user');
      expect(result.senderWasBanned).toBe(false);
      expect(prisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ flaggedByFilter: false }),
      }));
    });

    it('censura el contenido y suma un strike si el mensaje está marcado', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(session);
      prisma.user.update.mockResolvedValue({ strikes: 1, status: 'ACTIVE' });
      prisma.message.create.mockResolvedValue({ id: 'msg1', flaggedByFilter: true });
      prisma.chatSession.update.mockResolvedValue({});

      const result = await service.saveMessage('session1', 'buyer-user', 'Te cuento: 71234567 y hola@example.com');

      expect(prisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ content: 'Te cuento: 71234567 y •••', flaggedByFilter: true }),
      }));
      expect(result.message.showDisclaimer).toBe(true);
      expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'buyer-user' }, data: { strikes: { increment: 1 } } });
      expect(result.senderWasBanned).toBe(false);
    });

    it.each([
      { strikes: 3, status: 'SUSPENDED', suspendedUntil: expect.any(Date) },
      { strikes: 5, status: 'BANNED', suspendedUntil: null },
    ])('cambia la cuenta a $status al llegar a $strikes strikes', async ({ strikes, status, suspendedUntil }) => {
      prisma.chatSession.findUnique.mockResolvedValue(session);
      prisma.user.update.mockResolvedValueOnce({ strikes, status: 'ACTIVE' });
      prisma.message.create.mockResolvedValue({ id: 'msg1', flaggedByFilter: true });
      const result = await service.saveMessage('session1', 'buyer-user', 'Escríbeme en t.me/tienda');
      expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'buyer-user' }, data: { status, suspendedUntil } });
      expect(result.senderWasBanned).toBe(true);
    });

    it('guarda el teléfono y WhatsApp sin crear una infracción', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(session);
      prisma.message.create.mockImplementation(({ data }) => data);
      const content = 'Mi número es 71234567 o https://wa.me/59171234567';
      const { message } = await service.saveMessage('session1', 'buyer-user', content);
      expect(message).toMatchObject({ content, flaggedByFilter: false, showDisclaimer: false });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('guarda un pin con coordenadas y genera el mismo mensaje que consume el gateway', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(session);
      prisma.message.create.mockImplementation(({ data }) => data);
      const meta = { lat: -16.5, lng: -68.15, label: 'Plaza Mayor' };
      const { message } = await service.saveMessage('session1', 'buyer-user', meta.label, meta);
      expect(message).toMatchObject({ content: 'Plaza Mayor', kind: 'LOCATION', meta, showDisclaimer: false });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('getMessages', () => {
    it('limita el "take" a un máximo de 100 y devuelve en orden cronológico ascendente', async () => {
      prisma.message.findMany.mockResolvedValue([{ id: 'm2' }, { id: 'm1' }]);

      const result = await service.getMessages('session1', 500);

      expect(prisma.message.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }));
      expect(result).toEqual([{ id: 'm1' }, { id: 'm2' }]);
    });
  });
  describe('encargados de tienda (STORE_MANAGER) y métricas de respuesta', () => {
    const baseSession = {
      id: 'session1',
      sellerId: 'seller1',
      messageCount: 2,
      stage: 'CONSULTA_NUEVA',
      assignedStaffId: null,
      firstUnansweredAt: null as Date | null,
      buyer: { userId: 'buyer-user' },
      seller: { userId: 'seller-user' },
    };

    beforeEach(() => {
      prisma.message.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'm1', ...data }));
      prisma.chatSession.update.mockResolvedValue({});
    });

    it('un encargado activo de la tienda puede ver la sesión; uno de otra tienda o inactivo no', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(baseSession);

      prisma.storeStaff.findUnique.mockResolvedValueOnce({ userId: 'staff1', sellerId: 'seller1', isActive: true });
      await expect(service.getSessionForUser('session1', 'staff1')).resolves.toBeDefined();

      prisma.storeStaff.findUnique.mockResolvedValueOnce({ userId: 'staff2', sellerId: 'otra-tienda', isActive: true });
      await expect(service.getSessionForUser('session1', 'staff2')).rejects.toThrow(BadRequestException);

      prisma.storeStaff.findUnique.mockResolvedValueOnce({ userId: 'staff3', sellerId: 'seller1', isActive: false });
      await expect(service.getSessionForUser('session1', 'staff3')).rejects.toThrow(BadRequestException);
    });

    it('archiva por separado y comprueba el acceso', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(baseSession);
      await service.setArchived('session1', 'buyer-user', true);
      expect(prisma.$executeRaw.mock.calls[0][1].sql).toBe('"buyerArchivedAt"');
      expect(prisma.$executeRaw.mock.calls[0][2]).toBeInstanceOf(Date);
      await service.setArchived('session1', 'seller-user', false);
      expect(prisma.$executeRaw.mock.calls[1][1].sql).toBe('"sellerArchivedAt"');
      expect(prisma.$executeRaw.mock.calls[1][2]).toBeNull();
      await expect(service.setArchived('session1', 'otro', true)).rejects.toThrow('acceso');
    });

    it('el mensaje del comprador abre la cola sin responder (firstUnansweredAt) y no suma métricas', async () => {
      prisma.chatSession.findUnique.mockResolvedValue(baseSession);

      await service.saveMessage('session1', 'buyer-user', 'hola, ¿tienen talla M?');

      const update = prisma.chatSession.update.mock.calls[0][0].data;
      expect(update.firstUnansweredAt).toBeInstanceOf(Date);
      expect(update.sellerArchivedAt).toBeNull();
      expect(update.buyerArchivedAt).toBeUndefined();
      expect(update.lastBuyerMessageAt).toBeInstanceOf(Date);
      expect(prisma.message.create.mock.calls[0][0].data.kind).toBe('BUYER');
      expect(prisma.staffResponseStat.upsert).not.toHaveBeenCalled();
    });

    it('la respuesta del encargado registra tiempo de respuesta, lo asigna a la conversación y suma la métrica horaria', async () => {
      const firstUnansweredAt = new Date(Date.now() - 90_000); // hace 90 s
      prisma.chatSession.findUnique.mockResolvedValue({ ...baseSession, firstUnansweredAt });
      prisma.storeStaff.findUnique.mockResolvedValue({ userId: 'staff1', sellerId: 'seller1', isActive: true });

      const result = await service.saveMessage('session1', 'staff1', 'Sí, tenemos talla M');

      const msg = prisma.message.create.mock.calls[0][0].data;
      expect(msg.kind).toBe('STAFF');
      expect(msg.responseTimeSec).toBeGreaterThanOrEqual(89);
      expect(msg.responseTimeSec).toBeLessThanOrEqual(92);

      const update = prisma.chatSession.update.mock.calls[0][0].data;
      expect(update.firstUnansweredAt).toBeNull();
      expect(update.buyerArchivedAt).toBeNull();
      expect(update.sellerArchivedAt).toBeUndefined();
      expect(update.assignedStaffId).toBe('staff1');

      const upsert = prisma.staffResponseStat.upsert.mock.calls[0][0];
      expect(upsert.where.staffUserId_hourBucket.staffUserId).toBe('staff1');
      expect(upsert.where.staffUserId_hourBucket.hourBucket.getUTCMinutes()).toBe(0);
      expect(upsert.create).toEqual(expect.objectContaining({ sellerId: 'seller1', replies: 1, answeredChats: 1 }));
      expect(upsert.update).toEqual(expect.objectContaining({ replies: { increment: 1 }, answeredChats: { increment: 1 } }));
      expect(result.recipientUserId).toBe('buyer-user');
    });

    it('un segundo mensaje seguido del encargado cuenta como mensaje pero no como conversación atendida', async () => {
      prisma.chatSession.findUnique.mockResolvedValue({ ...baseSession, assignedStaffId: 'staff1', firstUnansweredAt: null });
      prisma.storeStaff.findUnique.mockResolvedValue({ userId: 'staff1', sellerId: 'seller1', isActive: true });

      await service.saveMessage('session1', 'staff1', 'Te envío las medidas');

      expect(prisma.message.create.mock.calls[0][0].data.responseTimeSec).toBeNull();
      const upsert = prisma.staffResponseStat.upsert.mock.calls[0][0];
      expect(upsert.create.answeredChats).toBe(0);
      expect(upsert.update).toEqual({ replies: { increment: 1 } });
      // ya estaba asignada: no se reasigna
      expect(prisma.chatSession.update.mock.calls[0][0].data.assignedStaffId).toBeUndefined();
    });

    it('el encargado ve todas las conversaciones de su tienda con role=seller', async () => {
      prisma.storeStaff.findUnique.mockResolvedValue({ userId: 'staff1', sellerId: 'seller1', isActive: true, seller: {} });
      prisma.chatSession.findMany.mockResolvedValue([]);

      await service.getUserSessions('staff1', { role: 'seller' });

      expect(prisma.chatSession.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { sellerId: 'seller1', buyer: { user: { blocksReceived: { none: { blockerId: 'staff1' } } } } } }));
    });
  });

  describe('getUserSessions (filtros por etapa y rol)', () => {
    const visibleUser = { blocksReceived: { none: { blockerId: 'user1' } } };
    const buyerFilter = {
      buyer: { userId: 'user1' },
      seller: { user: visibleUser },
      OR: [{ assignedStaffId: null }, { assignedStaff: visibleUser }],
    };
    const sellerFilter = { seller: { userId: 'user1' }, buyer: { user: visibleUser } };

    beforeEach(() => prisma.chatSession.findMany.mockResolvedValue([]));

    it('filtra y presenta el archivo del comprador sin mostrar fechas privadas', async () => {
      prisma.chatSession.findMany.mockResolvedValue([{
        id: 'chat', buyer: { userId: 'user1', user: { displayName: 'Ana', profilePictureUrl: null } },
        buyerArchivedAt: new Date(), sellerArchivedAt: null, messages: [],
      }]);
      const [row] = await service.getUserSessions('user1', { role: 'buyer', archived: 'true' });
      expect(row.archived).toBe(true);
      expect(row).not.toHaveProperty('sellerArchivedAt');
      expect(prisma.chatSession.findMany.mock.calls[0][0].where.AND[0].OR[0].buyerArchivedAt).toEqual({ not: null });
    });

    it('sin filtros trae sesiones como comprador o vendedor', async () => {
      await service.getUserSessions('user1');
      expect(prisma.chatSession.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { OR: [buyerFilter, sellerFilter] },
      }));
    });

    it('filtra por rol vendedor y etapa', async () => {
      await service.getUserSessions('user1', { role: 'seller', stage: 'POR_CONCRETAR' as any });
      expect(prisma.chatSession.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { ...sellerFilter, stage: 'POR_CONCRETAR' },
      }));
    });

    it('filtra por rol comprador', async () => {
      await service.getUserSessions('user1', { role: 'buyer' });
      expect(prisma.chatSession.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: buyerFilter,
      }));
    });
  });

  describe('getUserSessionCounts', () => {
    it('devuelve las 4 etapas, con 0 en las que no tienen sesiones', async () => {
      prisma.chatSession.groupBy.mockResolvedValue([
        { stage: 'CONSULTA_NUEVA', _count: { _all: 3 } },
        { stage: 'VENTA_CONCLUIDA', _count: { _all: 2 } },
      ]);

      const result = await service.getUserSessionCounts('user1', 'seller');

      expect(prisma.chatSession.groupBy).toHaveBeenCalledWith({
        by: ['stage'],
        where: { seller: { userId: 'user1' }, buyer: { user: { blocksReceived: { none: { blockerId: 'user1' } } } } },
        _count: { _all: true },
      });
      expect(result).toEqual({
        CONSULTA_NUEVA: 3,
        POR_CONCRETAR: 0,
        VENTA_CONCLUIDA: 2,
        CERRADO_DISPUTA: 0,
      });
    });
  });

  describe('markSaleConcluded', () => {
    it('pasa a VENTA_CONCLUIDA solo desde CONSULTA_NUEVA o POR_CONCRETAR, buscando por el trío', async () => {
      prisma.chatSession.updateMany.mockResolvedValue({ count: 1 });

      prisma.chatSession.findFirst.mockResolvedValue({ id: 'session1', orderId: null });
      await service.markSaleConcluded('buyer1', 'seller1', 'prod1');

      expect(prisma.chatSession.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'session1',
          orderId: null,
          stage: { in: ['CONSULTA_NUEVA', 'POR_CONCRETAR'] },
          saleOffers: { none: { status: { in: ['PENDING', 'PAYING'] } } },
        },
        data: { stage: 'VENTA_CONCLUIDA' },
      });
    });
  });

  it('devuelve los User.id de los participantes en el detalle de sesión', async () => {
    prisma.chatSession.findUnique.mockResolvedValue({
      id: 'chat1', stage: 'CONSULTA_NUEVA', buyerId: 'buyerProfile1', sellerId: 'sellerProfile1',
      buyer: { userId: 'buyer1', contactName: 'Comprador' },
      seller: { userId: 'owner1', bankAccount: '123456' },
    });
    prisma.saleOffer = { findFirst: jest.fn().mockResolvedValue(null) };

    await expect(service.getSessionDetail('chat1', 'buyer1')).resolves.toEqual({
      canReview:false, reviewId:null,
      archived: false,
      id: 'chat1', stage: 'CONSULTA_NUEVA', buyerId: 'buyerProfile1', sellerId: 'sellerProfile1',
      buyer: { userId: 'buyer1' },
      seller: { userId: 'owner1' },
    });
  });

  describe('bandeja: último mensaje, no leídos y marcar como leído', () => {
    const session = (id: string, buyerUserId: string, last: any = null) => ({
      id,
      buyer: { userId: buyerUserId, user: { email: 'daniela.rojas@gmail.com', displayName: null, profilePictureUrl: null } },
      seller: { id: 'seller1', userId: 'owner1', storeName: 'Tienda', logoUrl: null },
      product: { id: 'p1', title: 'Polera', imageUrls: [] },
      assignedStaff: null,
      messages: last ? [last] : [],
    });

    it('oculta la identidad personal del encargado al comprador', async () => {
      prisma.chatSession.findMany.mockResolvedValue([
        { ...session('chat', 'buyer'), assignedStaff: { id: 'e', displayName: 'Ana', email: 'staff@mail.com' } },
      ]);
      const [row] = await service.getUserSessions('buyer', { role: 'buyer' });
      expect(row.assignedStaff).toBeNull();
      expect(row.seller.storeName).toBe('Tienda');
    });

    it('returns the buyer photo and store logo in both list and detail', async () => {
      const row = session('chat', 'buyer');
      const avatars = {
        buyer: { userId: 'buyer', user: { profilePictureUrl: 'https://example.org/photo.jpg' } },
        seller: { userId: 'owner1', logoUrl: 'https://example.org/logo.png' },
      };
      Object.assign(row.buyer.user, avatars.buyer.user);
      Object.assign(row.seller, avatars.seller);
      prisma.chatSession.findMany.mockResolvedValue([row]);
      prisma.chatSession.findUnique.mockResolvedValue(row);
      prisma.saleOffer = { findFirst: jest.fn().mockResolvedValue(null) };
      expect(await service.getUserSessions('buyer', { role: 'buyer' })).toMatchObject([avatars]);
      expect(await service.getSessionDetail('chat', 'buyer')).toMatchObject(avatars);
    });

    it('trae lastMessage, unreadCount por lado, myRole y el nombre visible del comprador (sin correo)', async () => {
      prisma.sellerProfile.findUnique.mockResolvedValue({ id: 'seller1', deletedAt: null });
      prisma.chatSession.findMany.mockResolvedValue([
        session('c1', 'otroComprador', { content: 'Hola', kind: 'BUYER', createdAt: new Date(), senderId: 'otroComprador' }),
        session('c2', 'user1'),
      ]);
      prisma.$queryRaw
        .mockResolvedValueOnce([{ id: 'c2', count: 1n }]) // como comprador
        .mockResolvedValueOnce([{ id: 'c1', count: 3n }]); // como tienda

      const res: any = await service.getUserSessions('user1');

      expect(res[0]).toEqual(expect.objectContaining({ id: 'c1', unreadCount: 3, myRole: 'seller', lastMessage: expect.objectContaining({ content: 'Hola' }) }));
      expect(res[0].buyer).toEqual({ userId: 'otroComprador', user: { displayName: 'Daniela Rojas', profilePictureUrl: null } });
      expect(res[0].seller).toEqual({ id: 'seller1', userId: 'owner1', storeName: 'Tienda', logoUrl: null });
      expect(prisma.chatSession.findMany).toHaveBeenCalledWith(expect.objectContaining({
        include: expect.objectContaining({
          seller: { select: expect.objectContaining({ userId: true }) },
        }),
      }));
      expect(res[1]).toEqual(expect.objectContaining({ id: 'c2', unreadCount: 1, myRole: 'buyer', lastMessage: null }));
      expect(res[0].messages).toBeUndefined();
    });

    it('resumen de no leídos para el badge', async () => {
      prisma.chatSession.findMany.mockResolvedValue([{ id: 'c1', buyer: { userId: 'user1' } }, { id: 'c2', buyer: { userId: 'user1' } }]);
      prisma.$queryRaw.mockResolvedValueOnce([{ id: 'c1', count: 2 }, { id: 'c2', count: 0 }]);
      await expect(service.getUnreadSummary('user1')).resolves.toEqual({ conversations: 1, messages: 2 });
    });

    it('marcar como leído actualiza solo la marca del lado del usuario (sin tocar updatedAt)', async () => {
      prisma.chatSession.findUnique.mockResolvedValue({ id: 'c1', sellerId: 'seller1', buyer: { userId: 'buyer1' }, seller: { userId: 'owner1' } });
      const res = await service.markAsRead('c1', 'owner1');
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(prisma.chatSession.update).not.toHaveBeenCalled();
      expect(res).toEqual(expect.objectContaining({ chatSessionId: 'c1', unreadCount: 0 }));
    });

    it('un tercero no puede marcarla', async () => {
      prisma.chatSession.findUnique.mockResolvedValue({ id: 'c1', sellerId: 'seller1', buyer: { userId: 'buyer1' }, seller: { userId: 'owner1' } });
      await expect(service.markAsRead('c1', 'intruso')).rejects.toThrow(BadRequestException);
    });
  });
});
