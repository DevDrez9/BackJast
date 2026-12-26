import { ProductCacheService } from '../products/product-cache.service';
import { Prisma } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { SupportService } from './support.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { ReviewsService } from '../reviews/reviews.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EscrowService } from '../escrow/escrow.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';

describe('SupportService', () => {
  let service: SupportService;
  let prisma: any;
  let payments: any;
  let reviews: any;

  it('valida el video y evita reportes abiertos duplicados', async () => {
    prisma.$transaction.mockImplementation(fn => fn(prisma));
    prisma.storeVideo = { findFirst: jest.fn().mockResolvedValueOnce(null).mockResolvedValue({ id: 'v' }) };
    const report = () => service.createTicket({ entityType: 'VIDEO', relatedEntityId: 'v', reason: 'SPAM' }, 'u');
    await expect(report()).rejects.toThrow(NotFoundException);
    expect(prisma.storeVideo.findFirst.mock.calls[0][0].where.OR).toContainEqual({ authorType: 'BUYER', author: {
      status: 'ACTIVE', deletedAt: null,
      blocksSent: { none: { blockedId: 'u' } },
      blocksReceived: { none: { blockerId: 'u' } },
    } });
    prisma.supportTicket.create.mockResolvedValue({ id: 'ticket' });
    await expect(report()).resolves.toEqual({ id: 'ticket' });
    prisma.supportTicket.findFirst.mockResolvedValue({ id: 'ticket' });
    await expect(report()).rejects.toThrow(BadRequestException);
    expect(prisma.supportTicket.create).toHaveBeenCalledTimes(1);
  });

  it('lista el reporte de un video sin tienda con el título del video', async () => {
    prisma.supportTicket.findMany.mockResolvedValue([
      { id: 'ticket', entityType: 'VIDEO', relatedEntityId: 'v', reason: 'SPAM', creatorId: 'u' },
    ]);
    prisma.user.findMany = jest.fn().mockResolvedValue([]);
    prisma.orderTicket.findMany = jest.fn().mockResolvedValue([]);
    prisma.paymentIntent = { findMany: jest.fn().mockResolvedValue([]) };
    prisma.review.findMany = jest.fn().mockResolvedValue([]);
    prisma.storeVideo = { findMany: jest.fn().mockResolvedValue([
      { id: 'v', sellerId: null, seller: null, caption: 'Video reportado' },
    ]) };
    const { data } = await service.getTickets({ entityType: 'VIDEO' }, undefined, true);
    expect(data[0]).toMatchObject({ related: { sellerId: null, storeName: null, title: 'Video reportado' } });
  });

  beforeEach(async () => {
    prisma = {
      supportTicket: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn(),
      },
      orderTicket: {
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn(),
        aggregate: jest.fn(),
      },
      chatSession: { updateMany: jest.fn() },
      review: { findUnique: jest.fn() },
      product: { update: jest.fn().mockResolvedValue({}) },
      paymentLog: { create: jest.fn().mockResolvedValue({}), findUnique: jest.fn().mockResolvedValue(null) },
      shipment: { findUnique: jest.fn(), update: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      user: { count: jest.fn() },
      sellerProfile: { count: jest.fn().mockResolvedValue(0) },
      identityVerification: { count: jest.fn().mockResolvedValue(0) },
      riderApplication: { count: jest.fn().mockResolvedValue(0) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      // Prisma $transaction en forma de array: los queries ya se invocaron
      // (eagerly) al construir el array, así que basta con esperarlos todos.
      $transaction: jest.fn((ops: any[]) => Promise.all(ops)),
    };
    // Los reembolsos de órdenes van contra el PaymentIntent (QR único por checkout)
    payments = { refund: jest.fn() };
    reviews = { adminHideReview: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SupportService,
        { provide: ProductCacheService, useValue: { invalidate: jest.fn() } },
        { provide: PrismaService, useValue: prisma },
        { provide: PaymentsService, useValue: { createRefund: jest.fn() } },
        { provide: PaymentIntentsService, useValue: payments },
        { provide: ReviewsService, useValue: reviews },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: EscrowService, useValue: { refundEscrow: jest.fn(), releaseEscrowToSeller: jest.fn(), releaseNow: jest.fn() } },
      ],
    }).compile();

    service = module.get<SupportService>(SupportService);
  });

  describe('createTicket — entityType ORDER (comportamiento existente, sin modificar en esta ronda)', () => {
    const dto: any = { entityType: 'ORDER', relatedEntityId: 'order1', reason: 'No llegó el producto' };

    it('rechaza si ya hay una disputa abierta para la orden', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue({ id: 'existing-ticket' });

      await expect(service.createTicket(dto, 'user1')).rejects.toThrow(BadRequestException);
      expect(prisma.orderTicket.findUnique).not.toHaveBeenCalled();
    });

    it('rechaza si la orden no existe', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue(null);
      prisma.orderTicket.findUnique.mockResolvedValue(null);

      await expect(service.createTicket(dto, 'user1')).rejects.toThrow(NotFoundException);
    });

    it('rechaza si el usuario no es comprador ni vendedor de la orden', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue(null);
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'order1',
        paymentStatus: 'HELD_IN_ESCROW',
        buyer: { userId: 'otro-buyer' },
        product: { seller: { userId: 'otro-seller' } },
      });

      await expect(service.createTicket(dto, 'user1')).rejects.toThrow(BadRequestException);
    });

    it('rechaza si la orden no está pagada o ya fue reembolsada', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue(null);
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'order1',
        paymentStatus: 'AWAITING_QR',
        buyer: { userId: 'user1' },
        product: { seller: { userId: 'seller-user' } },
      });

      await expect(service.createTicket(dto, 'user1')).rejects.toThrow(BadRequestException);
    });

    it('marca la orden como DISPUTED y crea el ticket cuando todo es válido', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue(null);
      prisma.orderTicket.findUnique.mockResolvedValue({
        id: 'order1',
        paymentStatus: 'HELD_IN_ESCROW',
        buyer: { userId: 'user1' },
        product: { seller: { userId: 'seller-user' } },
      });
      prisma.supportTicket.create.mockResolvedValue({ id: 'ticket1' });

      const result = await service.createTicket(dto, 'user1');

      expect(prisma.orderTicket.updateMany).toHaveBeenCalledWith({
        where: { id: 'order1', paymentStatus: 'HELD_IN_ESCROW' },
        data: { paymentStatus: 'DISPUTED' },
      });
      expect(result).toEqual({ id: 'ticket1' });
    });
  });

  describe('createTicket — entityType REVIEW (nuevo)', () => {
    const dto: any = { entityType: 'REVIEW', relatedEntityId: 'review1', reason: 'Comentario difamatorio' };

    it('rechaza si ya hay un reporte abierto para esa reseña', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue({ id: 'existing-ticket' });

      await expect(service.createTicket(dto, 'user1')).rejects.toThrow(BadRequestException);
      expect(prisma.review.findUnique).not.toHaveBeenCalled();
    });

    it('rechaza si la reseña no existe', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue(null);
      prisma.review.findUnique.mockResolvedValue(null);

      await expect(service.createTicket(dto, 'user1')).rejects.toThrow(NotFoundException);
    });

    it('rechaza si el usuario no es comprador ni vendedor de la reseña', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue(null);
      prisma.review.findUnique.mockResolvedValue({
        id: 'review1',
        buyer: { userId: 'otro-buyer' },
        seller: { userId: 'otro-seller' },
      });

      await expect(service.createTicket(dto, 'user1')).rejects.toThrow(BadRequestException);
    });

    it('permite al vendedor reportar una reseña recibida y crea el ticket', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue(null);
      prisma.review.findUnique.mockResolvedValue({
        id: 'review1',
        buyer: { userId: 'otro-buyer' },
        seller: { userId: 'user1' },
      });
      prisma.supportTicket.create.mockResolvedValue({ id: 'ticket1' });

      const result = await service.createTicket(dto, 'user1');

      expect(result).toEqual({ id: 'ticket1' });
    });

    it('permite al comprador reportar su propia reseña y crea el ticket', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue(null);
      prisma.review.findUnique.mockResolvedValue({
        id: 'review1',
        buyer: { userId: 'user1' },
        seller: { userId: 'otro-seller' },
      });
      prisma.supportTicket.create.mockResolvedValue({ id: 'ticket1' });

      await expect(service.createTicket(dto, 'user1')).resolves.toEqual({ id: 'ticket1' });
    });
  });

  describe('resolveTicket', () => {
    it('rechaza con ConflictException si el ticket ya no puede ser reclamado', async () => {
      prisma.supportTicket.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REFUND_BUYER' as any }))
        .rejects.toThrow(/resuelto, cerrado o está siendo procesado/);
      expect(prisma.supportTicket.findUnique).not.toHaveBeenCalled();
    });

    it('rechaza si el ticket no existe después de reclamarlo', async () => {
      prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
      prisma.supportTicket.findUnique.mockResolvedValue(null);

      await expect(service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REFUND_BUYER' as any })).rejects.toThrow(NotFoundException);
    });

    it('revierte el ticket a OPEN si falla la resolución', async () => {
      prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
      prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'ORDER', relatedEntityId: 'order1' });
      prisma.orderTicket.findUnique.mockResolvedValue({ id: 'order1', paymentIntentId: 'pi1', productId: 'prod1', quantity: 2, totalAmount: 100 });
      payments.refund.mockRejectedValue(new Error('Gateway error'));

      await expect(service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REFUND_BUYER' as any })).rejects.toThrow('Gateway error');

      expect(prisma.supportTicket.update).toHaveBeenCalledWith({
        where: { id: 'ticket1' },
        data: { status: 'OPEN', supportAgentId: null },
      });
    });

    describe('entityType ORDER', () => {
      it('REFUND_BUYER: reembolsa la orden contra su PaymentIntent, marca REFUNDED y devuelve el stock', async () => {
        prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'ORDER', relatedEntityId: 'order1' });
        prisma.supportTicket.update.mockResolvedValue({ id: 'ticket1', status: 'RESOLVED' });
        prisma.orderTicket.findUnique.mockResolvedValue({ id: 'order1', paymentIntentId: 'pi1', productId: 'prod1', quantity: 2, totalAmount: 100, fulfillmentMode: 'COORDINATED' });

        await service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REFUND_BUYER' as any });

        expect(payments.refund).toHaveBeenCalledWith('pi1', 100, expect.stringContaining('ticket1'), 'refund-total-ticket1-order1');
        expect(prisma.orderTicket.update).toHaveBeenCalledWith({
          where: { id: 'order1' },
          data: { paymentStatus: 'REFUNDED' },
        });
        expect(prisma.product.update).toHaveBeenCalledWith({
          where: { id: 'prod1' },
          data: { stockAvailable: { increment: 2 } }, // el reservado ya se descontó al pagar
        });
        expect(prisma.paymentLog.create).toHaveBeenCalledWith(
          expect.objectContaining({ data: expect.objectContaining({ eventType: 'REFUND_COMPLETED', amount: 100 }) }),
        );
        expect(prisma.supportTicket.update).toHaveBeenCalledWith({
          where: { id: 'ticket1' },
          data: expect.objectContaining({ status: 'RESOLVED', resolutionAction: 'REFUND_BUYER', resolvedAt: expect.any(Date) }),
        });
        expect(prisma.chatSession.updateMany).toHaveBeenCalledWith({ where: { orderId: 'order1' }, data: { stage: 'VENTA_CONCLUIDA' } });
        const saved = prisma.supportTicket.update.mock.calls[0][0].data;
        expect(saved.refundedAmount.toString()).toBe('100');
      });

      describe('REFUND_BUYER con refundDeliveryFee', () => {
        beforeEach(() => {
          prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
          prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'ORDER', relatedEntityId: 'order1' });
          prisma.supportTicket.update.mockResolvedValue({ id: 'ticket1', status: 'RESOLVED' });
          prisma.orderTicket.findUnique.mockResolvedValue({ id: 'order1', paymentIntentId: 'pi1', shipmentId: 'sh1', productId: 'prod1', quantity: 1, totalAmount: 100 });
        });

        it('devuelve también el envío si NO se entregó (una sola vez por envío)', async () => {
          prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'RETURNED_TO_STORE', deliveryFee: new Prisma.Decimal(15), intercityFee: new Prisma.Decimal(35) });

          await service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REFUND_BUYER' as any, refundDeliveryFee: true });

          expect(payments.refund).toHaveBeenCalledWith('pi1', 50, expect.stringContaining('envío'), 'delivery-fee-refund-sh1');
          expect(prisma.paymentLog.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ eventType: 'DELIVERY_FEE_REFUNDED', shipmentId: 'sh1', amount: 50, idempotencyKey: 'delivery-fee-refund-sh1' }),
          });
          // El envío queda marcado y el ticket registra producto + envío devueltos
          expect(prisma.shipment.update).toHaveBeenCalledWith({ where: { id: 'sh1' }, data: { deliveryFeeRefunded: true } });
          const saved = prisma.supportTicket.update.mock.calls[0][0].data;
          expect(saved.refundedAmount.toString()).toBe('150');
        });

        it('delivery prioritario no entregado: devuelve la tarifa prioritaria completa que se cobró', async () => {
          prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'FAILED_DELIVERY', deliveryType: 'PRIORITY', deliveryFee: new Prisma.Decimal(25), intercityFee: new Prisma.Decimal(0) });

          await service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REFUND_BUYER' as any, refundDeliveryFee: true });

          expect(payments.refund).toHaveBeenCalledWith('pi1', 25, expect.stringContaining('envío'), 'delivery-fee-refund-sh1');
          const saved = prisma.supportTicket.update.mock.calls[0][0].data;
          expect(saved.refundedAmount.toString()).toBe('125');
        });

        it('no devuelve el envío si ya se entregó o si ya se devolvió antes', async () => {
          prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'DELIVERED', deliveryFee: new Prisma.Decimal(15), intercityFee: new Prisma.Decimal(0) });
          await service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REFUND_BUYER' as any, refundDeliveryFee: true });
          expect(payments.refund).toHaveBeenCalledTimes(1); // solo el producto

          payments.refund.mockClear();
          prisma.shipment.findUnique.mockResolvedValue({ id: 'sh1', status: 'FAILED_DELIVERY', deliveryFee: new Prisma.Decimal(15), intercityFee: new Prisma.Decimal(0) });
          prisma.paymentLog.findUnique.mockResolvedValue({ id: 'ya' });
          await service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REFUND_BUYER' as any, refundDeliveryFee: true });
          expect(payments.refund).toHaveBeenCalledTimes(1);
        });

        it('sin la opción, el envío no se devuelve', async () => {
          await service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REFUND_BUYER' as any });
          expect(prisma.shipment.findUnique).not.toHaveBeenCalled();
        });
      });

      it('PARTIAL_REFUND: rechaza un monto igual o mayor al total de la orden', async () => {
        prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'ORDER', relatedEntityId: 'order1' });
        prisma.orderTicket.findUnique.mockResolvedValue({ id: 'order1', paymentIntentId: 'pi1', totalAmount: 100 });

        await expect(service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'PARTIAL_REFUND' as any, amountToRefund: 150 })).rejects.toThrow(BadRequestException);
        expect(payments.refund).not.toHaveBeenCalled();
      });

      it('PARTIAL_REFUND con amountToRefund=0: rechaza', async () => {
        prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'ORDER', relatedEntityId: 'order1' });
        prisma.orderTicket.findUnique.mockResolvedValue({ id: 'order1', paymentIntentId: 'pi1', totalAmount: 100 });

        await expect(service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'PARTIAL_REFUND' as any, amountToRefund: 0 })).rejects.toThrow(BadRequestException);
        expect(payments.refund).not.toHaveBeenCalled();
      });

      it('PARTIAL_REFUND sin amountToRefund (undefined): rechaza', async () => {
        prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'ORDER', relatedEntityId: 'order1' });
        prisma.orderTicket.findUnique.mockResolvedValue({ id: 'order1', paymentIntentId: 'pi1', totalAmount: 100 });

        await expect(service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'PARTIAL_REFUND' as any, amountToRefund: undefined })).rejects.toThrow(BadRequestException);
        expect(payments.refund).not.toHaveBeenCalled();
      });

      it('PARTIAL_REFUND: procesa un reembolso parcial válido', async () => {
        prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'ORDER', relatedEntityId: 'order1' });
        prisma.supportTicket.update.mockResolvedValue({ id: 'ticket1', status: 'RESOLVED' });
        prisma.orderTicket.findUnique.mockResolvedValue({ id: 'order1', paymentIntentId: 'pi1', totalAmount: 100 });

        await service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'PARTIAL_REFUND' as any, amountToRefund: 40 });

        expect(payments.refund).toHaveBeenCalledWith('pi1', 40, expect.stringContaining('ticket1'), 'refund-partial-ticket1-order1-40');
        expect(prisma.orderTicket.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'order1' },
            data: expect.objectContaining({ totalAmount: 60, paymentStatus: 'HELD_IN_ESCROW' }),
          }),
        );
      });

      it('RELEASE_TO_SELLER: inicia el payout inmediato vía EscrowService.releaseNow', async () => {
        prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'ORDER', relatedEntityId: 'order1' });
        prisma.supportTicket.update.mockResolvedValue({ id: 'ticket1', status: 'RESOLVED' });
        prisma.orderTicket.findUnique.mockResolvedValue({ id: 'order1' });
        const escrow = (service as any).escrowService;

        const result = await service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'RELEASE_TO_SELLER' as any });

        expect(escrow.releaseNow).toHaveBeenCalledWith('order1');
        expect(payments.refund).not.toHaveBeenCalled();
        expect(result).toEqual({ id: 'ticket1', status: 'RESOLVED' });
      });

      it('si releaseNow falla, el ticket vuelve a OPEN para reintentar', async () => {
        prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'ORDER', relatedEntityId: 'order1' });
        prisma.orderTicket.findUnique.mockResolvedValue({ id: 'order1' });
        const escrow = (service as any).escrowService;
        escrow.releaseNow.mockRejectedValueOnce(new Error('estado inválido'));

        await expect(service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'RELEASE_TO_SELLER' as any })).rejects.toThrow();
        expect(prisma.supportTicket.update).toHaveBeenCalledWith({
          where: { id: 'ticket1' },
          data: { status: 'OPEN', supportAgentId: null },
        });
      });

      it('si la orden ya no existe, devuelve el ticket resuelto sin tocar pagos', async () => {
        prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'ORDER', relatedEntityId: 'order1' });
        prisma.supportTicket.update.mockResolvedValue({ id: 'ticket1', status: 'RESOLVED' });
        prisma.orderTicket.findUnique.mockResolvedValue(null);

        const result = await service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REFUND_BUYER' as any });

        expect(payments.refund).not.toHaveBeenCalled();
        expect(result).toEqual({ id: 'ticket1', status: 'RESOLVED' });
      });
    });

    describe('entityType REVIEW', () => {
      it('REMOVE_REVIEW: oculta la reseña reportada', async () => {
        prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'REVIEW', relatedEntityId: 'review1' });
        prisma.supportTicket.update.mockResolvedValue({ id: 'ticket1', status: 'RESOLVED' });
        prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: null });

        await service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REMOVE_REVIEW' as any });

        expect(reviews.adminHideReview).toHaveBeenCalledWith('review1');
      });

      it('REMOVE_REVIEW es idempotente: no falla ni vuelve a llamar a adminHideReview si la reseña ya estaba oculta', async () => {
        prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'REVIEW', relatedEntityId: 'review1' });
        prisma.supportTicket.update.mockResolvedValue({ id: 'ticket1', status: 'RESOLVED' });
        prisma.review.findUnique.mockResolvedValue({ id: 'review1', deletedAt: new Date() });

        await expect(service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'REMOVE_REVIEW' as any })).resolves.toBeDefined();
        expect(reviews.adminHideReview).not.toHaveBeenCalled();
      });

      it('DISMISS: marca el ticket resuelto sin ocultar la reseña', async () => {
        prisma.supportTicket.updateMany.mockResolvedValue({ count: 1 });
        prisma.supportTicket.findUnique.mockResolvedValue({ id: 'ticket1', entityType: 'REVIEW', relatedEntityId: 'review1' });
        prisma.supportTicket.update.mockResolvedValue({ id: 'ticket1', status: 'RESOLVED' });

        const result = await service.resolveTicket('ticket1', 'admin1', { resolutionAction: 'DISMISS' as any });

        expect(reviews.adminHideReview).not.toHaveBeenCalled();
        expect(result).toEqual({ id: 'ticket1', status: 'RESOLVED' });
      });
    });
  });

  describe('getAdminStats', () => {
    it('devuelve el resumen básico del panel', async () => {
      prisma.user.count.mockResolvedValue(10);
      prisma.orderTicket.count.mockResolvedValueOnce(5).mockResolvedValueOnce(1);
      prisma.orderTicket.aggregate.mockResolvedValue({ _sum: { totalAmount: 500 } });
      prisma.sellerProfile.count.mockResolvedValue(1);
      prisma.identityVerification.count.mockResolvedValue(12);
      prisma.riderApplication.count.mockResolvedValue(3);
      prisma.shipment.count.mockResolvedValue(2);
      prisma.supportTicket.count.mockResolvedValue(4);

      const result = await service.getAdminStats();

      expect(result).toEqual({
        totalUsers: 10,
        totalOrders: 5,
        fundsInEscrow: '500',
        kycPending: 1,
        identityInReview: 12,
        riderApplicationsPending: 3,
        failedDeliveries: 2,
        openDisputes: 4,
        payoutsFailed: 1,
      });
      expect(prisma.sellerProfile.count).toHaveBeenCalledWith({ where: { kycStatus: { in: ['PENDING', 'MANUAL_REVIEW'] } } });
      expect(prisma.identityVerification.count).toHaveBeenCalledWith({ where: { status: 'MANUAL_REVIEW' } });
      expect(prisma.shipment.count).toHaveBeenCalledWith({ where: { status: 'FAILED_DELIVERY' } });
    });

    it('usa "0" (string) como fondos en escrow cuando no hay órdenes retenidas', async () => {
      prisma.user.count.mockResolvedValue(0);
      prisma.orderTicket.count.mockResolvedValue(0);
      prisma.orderTicket.aggregate.mockResolvedValue({ _sum: { totalAmount: null } });

      const result = await service.getAdminStats();

      expect(result.fundsInEscrow).toBe('0');
    });
  });
});
