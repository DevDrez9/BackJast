import { activeChatStage, findActiveChat } from '../chat/active-chat';
import { ProductCacheService } from '../products/product-cache.service';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { DeliveryType, IntentStatus, PaymentStatus, Prisma, ProductStatus } from '@prisma/client';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService, NotificationType } from '../notifications/notifications.service';
import { ChatService } from '../chat/chat.service';
import { encryptDeterministic } from '../utils/encryption.util';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { emitPaymentConfirmed } from '../common/realtime/realtime-events';

/** PIN de entrega de 6 dígitos. */
export function generateDeliveryCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** Un pago recibido para un PaymentIntent (por webhook o verificado a mano por un admin). */
export interface ReceivedPayment {
  amount: Prisma.Decimal.Value;
  /** Referencia del banco/pasarela (bankReference) o, si no hay, el transactionId. */
  reference: string;
  /** idempotencyKey del PaymentLog PAYMENT_RECEIVED. */
  logKey: string;
  source: 'WEBHOOK' | 'MANUAL';
  /** Admin que verificó el pago a mano. */
  verifiedBy?: string;
  raw?: unknown;
}

export type ConfirmResult = 'PAID' | 'NOT_AWAITING' | 'FAILED';
export type ReviveResult = { ok: true; orders: number } | { ok: false; reason: 'NOT_EXPIRED' | 'UNAVAILABLE' | 'FAILED'; detail?: string };

type PaidOrder = {
  id: string;
  buyerId: string;
  productId: string;
  product: { sellerId: string; title: string; seller: { userId: string } };
  fulfillmentMode?: string;
  sourceSaleOfferId?: string | null;
  chatId?: string;
  shipment?: { deliveryType: DeliveryType } | null;
};

const ORDER_PRODUCT_SELECT = { select: { sellerId: true, title: true, seller: { select: { userId: true } } } } as const;
const ORDER_SHIPMENT_SELECT = { select: { deliveryType: true } } as const;

/** Un producto ya no se puede vender al recuperar un pago tardío. */
class UnavailableError extends Error {}

/**
 * Liquida el pago de un checkout (un QR por todo: productos + envíos):
 * - `confirmPayment`: pago a tiempo (intent AWAITING_PAYMENT).
 * - `reviveExpired`: pago que llegó después de vencer el QR (intent EXPIRED):
 *   si los productos siguen disponibles, recupera el checkout tal cual.
 * En ambos casos TODAS las órdenes quedan HELD_IN_ESCROW en una transacción
 * (o ninguna), se genera el PIN de cada envío y se registran los logs.
 */
@Injectable()
export class CheckoutSettlementService {
  private readonly logger = new Logger(CheckoutSettlementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly chatService: ChatService,
    private readonly productCache: ProductCacheService,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  async confirmPayment(intentId: string, payment: ReceivedPayment): Promise<ConfirmResult> {
    let paidOrders: PaidOrder[] = [];
    let buyerUserId: string | null = null;

    try {
      await this.prisma.$transaction(async (tx) => {
        const claim = await tx.paymentIntent.updateMany({
          where: { id: intentId, status: IntentStatus.AWAITING_PAYMENT },
          data: { status: IntentStatus.PAID, paidAt: new Date(), providerRef: payment.reference },
        });
        if (claim.count === 0) throw new Error('ALREADY_PROCESSED');

        const intent = await tx.paymentIntent.findUnique({
          where: { id: intentId },
          include: {
            buyer: { select: { userId: true } },
            shipments: true,
            orders: { where: { paymentStatus: PaymentStatus.AWAITING_QR }, omit: { sourceSaleOfferId: false }, include: { product: ORDER_PRODUCT_SELECT, shipment: ORDER_SHIPMENT_SELECT } },
          },
        });
        if (!intent) throw new Error('INTENT_NOT_FOUND');
        buyerUserId = intent.buyer?.userId ?? null;

        const moved = await tx.orderTicket.updateMany({
          where: { paymentIntentId: intentId, paymentStatus: PaymentStatus.AWAITING_QR },
          data: { paymentStatus: PaymentStatus.HELD_IN_ESCROW },
        });
        if (moved.count !== intent.orders.length) throw new Error('ORDERS_CHANGED');

        for (const order of intent.orders) {
          await tx.product.update({
            where: { id: order.productId },
            data: { stockReserved: { decrement: order.quantity } },
          });
        }

        await this.settleShipmentsAndLogs(tx, intentId, intent.shipments, intent.totalAmount, payment);
        paidOrders = [];
        for (const order of intent.orders) {
          paidOrders.push({ ...order, chatId: await this.openHandoff(tx, order) });
        }
      });
    } catch (err: any) {
      if (err.message === 'ALREADY_PROCESSED') {
        this.logger.warn(`El intent ${intentId} ya no estaba esperando pago (duplicado, concurrente o vencido)`);
        return 'NOT_AWAITING';
      }
      this.logger.error(`Fallo crítico confirmando el pago del intent ${intentId}`, err);
      return 'FAILED';
    }

    this.logger.log(`Intent ${intentId} pagado: ${paidOrders.length} órdenes en HELD_IN_ESCROW`);
    await this.productCache.invalidate(paidOrders.map((order) => order.productId));
    await this.afterPaid(paidOrders, buyerUserId, false);
    await emitPaymentConfirmed(this.prisma, this.realtime, intentId);
    return 'PAID';
  }

  /**
   * Pago tardío de un QR vencido: el checkout se recupera solo si TODOS los
   * productos siguen activos y con stock (el stock se había devuelto al vencer
   * el QR). Si alguno ya no está, no se toca nada y el pago se devuelve
   * (lo decide LatePaymentService).
   */
  async reviveExpired(intentId: string, payment: ReceivedPayment): Promise<ReviveResult> {
    let paidOrders: PaidOrder[] = [];
    let buyerUserId: string | null = null;

    try {
      await this.prisma.$transaction(async (tx) => {
        const claim = await tx.paymentIntent.updateMany({
          where: { id: intentId, status: IntentStatus.EXPIRED },
          data: { status: IntentStatus.PAID, paidAt: new Date(), providerRef: payment.reference },
        });
        if (claim.count === 0) throw new Error('NOT_EXPIRED');

        const intent = await tx.paymentIntent.findUnique({
          where: { id: intentId },
          include: {
            buyer: { select: { userId: true } },
            shipments: true,
            // Al vencer el QR las órdenes pasaron a REFUNDED sin cobro (releaseUnpaid)
            orders: { where: { paymentStatus: PaymentStatus.REFUNDED }, omit: { sourceSaleOfferId: false }, include: { product: ORDER_PRODUCT_SELECT, shipment: ORDER_SHIPMENT_SELECT } },
          },
        });
        if (!intent || intent.orders.length === 0) throw new Error('NOT_EXPIRED');
        buyerUserId = intent.buyer?.userId ?? null;

        for (const order of intent.orders) {
          if (order.sourceSaleOfferId) throw new UnavailableError(order.product.title);
          // Venta directa: el pago ya entró, no hace falta reservar
          const sold = await tx.product.updateMany({
            where: {
              id: order.productId,
              status: ProductStatus.ACTIVE,
              deletedAt: null,
              stockAvailable: { gte: order.quantity },
              seller: { deletedAt: null },
            },
            data: { stockAvailable: { decrement: order.quantity } },
          });
          if (sold.count === 0) throw new UnavailableError(order.product.title);

          if (order.offerId) {
            // El precio con oferta ya se cobró: se vuelve a contar la venta
            const offer = await tx.offer.update({
              where: { id: order.offerId },
              data: { unitsSold: { increment: order.quantity } },
            });
            if (offer.salesLimit !== null && offer.unitsSold >= offer.salesLimit && offer.status === 'ACTIVE') {
              await tx.offer.update({ where: { id: offer.id }, data: { status: 'SOLD_OUT' } });
            }
          }
        }

        const moved = await tx.orderTicket.updateMany({
          where: { paymentIntentId: intentId, paymentStatus: PaymentStatus.REFUNDED },
          data: { paymentStatus: PaymentStatus.HELD_IN_ESCROW },
        });
        if (moved.count !== intent.orders.length) throw new Error('ORDERS_CHANGED');

        await this.settleShipmentsAndLogs(tx, intentId, intent.shipments, intent.totalAmount, payment);
        paidOrders = [];
        for (const order of intent.orders) {
          paidOrders.push({ ...order, chatId: await this.openHandoff(tx, order) });
        }
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (err: any) {
      if (err instanceof UnavailableError) {
        return { ok: false, reason: 'UNAVAILABLE', detail: `"${err.message}" ya no está disponible` };
      }
      if (err.message === 'NOT_EXPIRED') return { ok: false, reason: 'NOT_EXPIRED' };
      this.logger.error(`No se pudo recuperar el checkout vencido ${intentId}`, err);
      return { ok: false, reason: 'FAILED' };
    }

    this.logger.log(`Intent vencido ${intentId} recuperado por pago tardío: ${paidOrders.length} órdenes en HELD_IN_ESCROW`);
    await this.productCache.invalidate(paidOrders.map((order) => order.productId));
    await this.afterPaid(paidOrders, buyerUserId, true);
    await emitPaymentConfirmed(this.prisma, this.realtime, intentId);
    return { ok: true, orders: paidOrders.length };
  }

  private async openHandoff(tx: Prisma.TransactionClient, order: PaidOrder) {
    if (order.fulfillmentMode !== 'COORDINATED') return undefined;
    await tx.orderTicket.update({
      where: { id: order.id },
      data: { deliveryStatus: 'AWAITING_HANDOFF', confirmationDeadline: null },
    });
    const linked = order.sourceSaleOfferId ? null : await tx.chatSession.findUnique({
      where: { orderId: order.id }, select: { id: true },
    });
    let sessionId: string;
    if (order.sourceSaleOfferId) {
      const session = await tx.chatSession.update({
        where: { orderId: order.id },
        data: { stage: 'VENTA_CONCLUIDA', buyerArchivedAt: null, sellerArchivedAt: null, messageCount: { increment: 1 } },
      });
      const offer = await tx.saleOffer.update({
        where: { orderId: order.id, status: 'PAYING' },
        data: { status: 'PAID' },
      });
      if (offer.variantId) {
        await tx.productVariant.update({
          where: { id: offer.variantId },
          data: { stockReserved: { decrement: offer.quantity } },
        });
      }
      sessionId = session.id;
    } else if (linked) {
      await tx.chatSession.update({ where: { id: linked.id }, data: { buyerArchivedAt: null, sellerArchivedAt: null, messageCount: { increment: 1 } } });
      sessionId = linked.id;
    } else {
      const key = { buyerId: order.buyerId, sellerId: order.product.sellerId, productId: order.productId };
      let session = await findActiveChat(tx, key);
      if (!session) {
        await tx.chatSession.createMany({ data: { ...key, stage: 'POR_CONCRETAR' }, skipDuplicates: true });
        session = await findActiveChat(tx, key);
      }
      const locked = session && await tx.chatSession.updateMany({
        where: {
          id: session.id, stage: activeChatStage, OR: [{ orderId: null }, { orderId: order.id }],
          saleOffers: { none: { status: { in: ['PENDING', 'PAYING'] } } },
        },
        data: { orderId: order.id, stage: 'POR_CONCRETAR', buyerArchivedAt: null, sellerArchivedAt: null, messageCount: { increment: 1 } },
      });
      if (session && locked?.count) {
        sessionId = session.id;
      } else {
        const dedicated = await tx.chatSession.create({
          data: { ...key, stage: 'VENTA_CONCLUIDA', orderId: order.id, messageCount: 1 },
        });
        sessionId = dedicated.id;
      }
    }
    await tx.message.create({
      data: {
        chatSessionId: sessionId,
        senderId: order.product.seller.userId,
        kind: 'SYSTEM',
        content: 'Pago recibido. Coordinen aquí la entrega o el envío. El dinero se libera cuando los dos confirmen la entrega.',
        meta: { orderId: order.id },
      },
    });
    return sessionId;
  }

  /** PIN por envío, logs de envío cobrado y del pago recibido. */
  private async settleShipmentsAndLogs(
    tx: Prisma.TransactionClient,
    intentId: string,
    shipments: { id: string; deliveryFee: Prisma.Decimal; intercityFee: Prisma.Decimal }[],
    totalAmount: Prisma.Decimal,
    payment: ReceivedPayment,
  ) {
    for (const shipment of shipments) {
      await tx.shipment.update({
        where: { id: shipment.id },
        data: { deliveryCodeEnc: encryptDeterministic(generateDeliveryCode()), codeAttempts: 0 },
      });
      await tx.paymentLog.create({
        data: {
          paymentIntentId: intentId,
          shipmentId: shipment.id,
          eventType: 'DELIVERY_FEE_COLLECTED',
          amount: new Prisma.Decimal(shipment.deliveryFee).add(shipment.intercityFee),
          idempotencyKey: `delivery-fee-${shipment.id}`,
        },
      });
    }

    await tx.paymentLog.create({
      data: {
        paymentIntentId: intentId,
        eventType: 'PAYMENT_RECEIVED',
        amount: totalAmount,
        providerRef: payment.reference,
        idempotencyKey: payment.logKey,
        rawPayload: { source: payment.source, verifiedBy: payment.verifiedBy ?? null, payload: (payment.raw ?? null) as any },
      },
    });
  }

  private async notify(userId: string, title: string, message: string, type: NotificationType, link?: string) {
    try {
      await this.notificationsService.createNotification(userId, title, message, type, link);
    } catch (err) {
      this.logger.error(`Error enviando notificación "${title}" a ${userId}`, err as any);
    }
  }

  /** Efectos secundarios (fuera de la transacción: nunca revierten un pago). */
  private async afterPaid(orders: PaidOrder[], buyerUserId: string | null, late: boolean) {
    for (const order of orders) {
      if (order.chatId) {
        const link = `/chat/${order.chatId}`;
        const message = `El pedido de "${order.product.title}" fue pagado. Coordinen la entrega en el chat.`;
        await this.notify(order.product.seller.userId, 'Pago recibido', message, 'ORDER', link);
        if (buyerUserId) await this.notify(buyerUserId, 'Pago recibido', message, 'ORDER', link);
        continue;
      }
      try {
        await this.chatService.markSaleConcluded(order.buyerId, order.product.sellerId, order.productId, order.id);
      } catch (chatErr) {
        this.logger.error(`No se pudo marcar como VENTA_CONCLUIDA el chat de la orden ${order.id}`, chatErr as any);
      }
      const priority = order.shipment?.deliveryType === DeliveryType.PRIORITY;
      await this.notify(
        order.product.seller.userId,
        priority ? 'Pedido prioritario pagado' : 'Nuevo pedido pagado',
        priority
          ? `El pedido de "${order.product.title}" fue pagado con delivery PRIORITARIO. Prepáralo cuanto antes: el repartidor lo recoge primero.`
          : `El pedido de "${order.product.title}" fue pagado. Prepáralo para que el repartidor lo recoja.`,
        'ORDER',
        `/orders/${order.id}`,
      );
    }
    if (buyerUserId && orders.some((order) => !order.chatId)) {
      await this.notify(
        buyerUserId,
        'Pago exitoso',
        late
          ? 'Tu pago llegó después de que venciera el QR, pero tu compra se recuperó. Te avisaremos cuando el repartidor recoja tu pedido.'
          : 'Tu pago fue confirmado. Te avisaremos cuando el repartidor recoja tu pedido.',
        'ORDER',
        '/orders',
      );
    }
  }
}
