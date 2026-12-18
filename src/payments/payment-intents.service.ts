import { invalidateSellerTerms } from '../plans/commission.util';
import { activeChatStage } from '../chat/active-chat';
import { activeSaleOffer } from '../chat/sale-offer.view';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { LiveStockEventsService } from '../lives/live-stock-events.service';
import { ProductCacheService } from '../products/product-cache.service';
import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { IntentStatus, PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from './payments.service';

/** Redondea a 2 decimales con Decimal (evita errores de coma flotante). */
export function money(value: Prisma.Decimal.Value): Prisma.Decimal {
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * Un PaymentIntent = un QR de la pasarela. Su id es el `transactionId`.
 * - CHECKOUT: cubre todas las órdenes y envíos de un checkout (un solo QR).
 * - FEATURED: compra de días de destacado (no pasa por escrow).
 *
 * Centraliza los reembolsos contra un intent para que la suma devuelta nunca
 * supere lo cobrado, aunque varias órdenes del mismo QR se reembolsen por
 * separado (disputas, devoluciones, pagos tardíos).
 */
@Injectable()
export class PaymentIntentsService {
  private readonly logger = new Logger(PaymentIntentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsService: PaymentsService,
    private readonly productCache: ProductCacheService,
    @Optional() @InjectQueue('escrow') private readonly escrowQueue?: Queue,
    @Optional() private readonly stockEvents?: LiveStockEventsService,
  ) {}

  /** Genera el QR en la pasarela usando el id del intent como transactionId. */
  async generateQr(intentId: string, amount: Prisma.Decimal.Value, description: string, purpose?: 'checkout' | 'featured' | 'subscription') {
    // El servicio de monedas usa este descriptor fijo en su llamada existente.
    const qrPurpose = purpose ?? (/^Recarga \d+ monedas$/.test(description) ? 'coins' : 'checkout');
    const qr = await this.paymentsService.generateQr(Number(money(amount).toFixed(2)), intentId, description, qrPurpose);
    if (qrPurpose === 'coins') await this.scheduleRelease(intentId, new Date(qr.expirationDate));
    return {
      qrCodeUrl: qr.qrImageBase64 as string,
      qrExpiresAt: new Date(qr.expirationDate),
      raw: qr,
    };
  }

  async scheduleRelease(intentId: string, qrExpiresAt: Date) {
    try {
      await this.escrowQueue?.add('releaseUnpaid', { intentId }, {
        jobId: 'release-unpaid-' + intentId,
        delay: Math.max(0, qrExpiresAt.getTime() + 5_000 - Date.now()),
        attempts: 3,
        backoff: { type: 'exponential', delay: 1_000 },
        removeOnComplete: true,
        removeOnFail: true,
      });
    } catch (error) {
      this.logger.warn('No se pudo programar el vencimiento del QR ' + intentId, error);
    }
  }

  /**
   * Reembolsa `amount` contra el intent. Primero reserva el monto de forma
   * atómica y luego llama a la pasarela; si la pasarela falla, revierte la reserva.
   *
   * Tope: lo cobrado MENOS la tarifa de servicio (serviceFeeAmount), que no se
   * devuelve en disputas ni devoluciones. Un pago que nunca se convirtió en
   * compra (QR vencido/cancelado) se devuelve completo por otro camino
   * (LatePaymentService → PaymentsService.createRefund).
   */
  async refund(intentId: string, amount: Prisma.Decimal.Value, note: string, idempotencyKey: string, tx?: Prisma.TransactionClient) {
    const value = money(amount);
    if (value.lte(0)) throw new BadRequestException('El monto a reembolsar debe ser mayor a 0');

    const reserved = await (tx ?? this.prisma).$executeRaw`
      UPDATE "PaymentIntent"
      SET "refundedAmount" = "refundedAmount" + ${value},
          "status" = (CASE WHEN "refundedAmount" + ${value} >= "totalAmount" - "serviceFeeAmount"
                          THEN 'REFUNDED' ELSE 'PARTIALLY_REFUNDED' END)::"IntentStatus",
          "updatedAt" = NOW()
      WHERE "id" = ${intentId}
        AND "status" IN ('PAID', 'PARTIALLY_REFUNDED')
        AND "refundedAmount" + ${value} <= "totalAmount" - "serviceFeeAmount"`;

    if (reserved === 0) {
      throw new BadRequestException('El reembolso supera el monto cobrado o el pago no está disponible para reembolso');
    }

    try {
      return await this.paymentsService.createRefund(intentId, Number(value.toFixed(2)), note, idempotencyKey);
    } catch (error) {
      if (tx) throw error;
      await this.prisma.$executeRaw`
        UPDATE "PaymentIntent"
        SET "refundedAmount" = "refundedAmount" - ${value},
            "status" = (CASE WHEN "refundedAmount" - ${value} <= 0
                            THEN 'PAID' ELSE 'PARTIALLY_REFUNDED' END)::"IntentStatus",
            "updatedAt" = NOW()
        WHERE "id" = ${intentId}`;
      throw error;
    }
  }

  /**
   * Libera un intent que no se pagó: intent → EXPIRED (QR vencido) o
   * CANCELLED (lo canceló el comprador/admin), órdenes → REFUNDED (no hubo
   * cobro), stock reservado → disponible, cupo de oferta devuelto, destacado →
   * CANCELLED. Idempotente: devuelve false si el intent ya no esperaba pago.
   *
   * Un pago que llegue después a un intent EXPIRED puede recuperar el checkout
   * (LatePaymentService); a uno CANCELLED siempre se le devuelve el dinero.
   */
  async releaseUnpaid(intentId: string, reason: 'EXPIRED' | 'CANCELLED' = 'EXPIRED'): Promise<boolean> {
    const productIds: string[] = [];
    const liveItems: { liveId: string; productId: string }[] = [];
    let cancelledSellerId: string | null = null;
    const releasedIntent = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.paymentIntent.updateMany({
        where: { id: intentId, status: IntentStatus.AWAITING_PAYMENT },
        data: { status: reason === 'CANCELLED' ? IntentStatus.CANCELLED : IntentStatus.EXPIRED },
      });
      if (claim.count === 0) return false;

      const orders = await tx.orderTicket.findMany({
        where: { paymentIntentId: intentId, paymentStatus: PaymentStatus.AWAITING_QR },
        select: { id: true, productId: true, quantity: true, offerId: true, liveId: true, sourceSaleOfferId: true },
      });

      for (const order of orders) {
        const released = await tx.orderTicket.updateMany({
          where: { id: order.id, paymentStatus: PaymentStatus.AWAITING_QR },
          data: { paymentStatus: PaymentStatus.REFUNDED },
        });
        if (released.count === 0) continue;
        await tx.product.update({
          where: { id: order.productId },
          data: {
            stockReserved: { decrement: order.quantity },
            stockAvailable: { increment: order.quantity },
          },
        });
        if (order.sourceSaleOfferId) {
          const saleOffer = await tx.saleOffer.findUniqueOrThrow({ where: { orderId: order.id } });
          const status = saleOffer.expiresAt > new Date() ? 'PENDING' : 'EXPIRED';
          await tx.saleOffer.update({ where: { id: saleOffer.id }, data: { orderId: null, status } });
          await tx.chatSession.updateMany({
            where: { orderId: order.id },
            data: { orderId: null, ...(status === 'EXPIRED' ? { buyerArchivedAt: null, sellerArchivedAt: null, stage: 'VENTA_CONCLUIDA' } : {}) },
          });
          if (saleOffer.variantId) {
            await tx.productVariant.update({
              where: { id: saleOffer.variantId },
              data: { stockAvailable: { increment: order.quantity }, stockReserved: { decrement: order.quantity } },
            });
          }
          if (status === 'EXPIRED') {
            await tx.message.create({
              data: { chatSessionId: saleOffer.chatSessionId, kind: 'SYSTEM', content: 'La tarjeta de venta venció', meta: { offerId: saleOffer.id } },
            });
          }
        }
        if (!order.sourceSaleOfferId) {
          await tx.chatSession.updateMany({
            where: { orderId: order.id, stage: activeChatStage, saleOffers: { none: activeSaleOffer().where } },
            data: { stage: 'VENTA_CONCLUIDA' },
          });
        }
        productIds.push(order.productId);
        if (order.liveId) liveItems.push({ liveId: order.liveId, productId: order.productId });
        if (order.offerId) await this.returnOfferUnits(tx, order.offerId, order.quantity);
      }

      await tx.featuredPlacement.updateMany({
        where: { paymentIntentId: intentId, status: 'AWAITING_PAYMENT' },
        data: { status: 'CANCELLED' },
      });

      // Suscripción nueva que no se pagó (una renovación vencida no toca la suscripción vigente)
      const cancelled = await tx.sellerSubscription.updateMany({
        where: { status: 'PENDING_PAYMENT', paymentIntents: { some: { id: intentId } } },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      if (cancelled?.count) {
        const intent = await tx.paymentIntent.findUnique({ where: { id: intentId }, select: { sellerId: true } });
        cancelledSellerId = intent?.sellerId ?? null;
      }

      return true;
    });
    if (cancelledSellerId) invalidateSellerTerms(this.prisma, cancelledSellerId);
    if (productIds.length) await this.productCache.invalidate(productIds);
    if (liveItems.length) await this.stockEvents?.publish(liveItems);
    return releasedIntent;
  }

  /**
   * Devuelve a la oferta las unidades de una venta que no se pagó. Si la
   * oferta se había agotado por esas unidades y sigue vigente, vuelve a ACTIVE.
   */
  private async returnOfferUnits(tx: Prisma.TransactionClient, offerId: string, quantity: number) {
    const res = await tx.offer.updateMany({
      where: { id: offerId, unitsSold: { gte: quantity } },
      data: { unitsSold: { decrement: quantity } },
    });
    if (res.count === 0) return;
    const offer = await tx.offer.findUnique({ where: { id: offerId } });
    if (
      offer &&
      offer.status === 'SOLD_OUT' &&
      !offer.deletedAt &&
      (offer.salesLimit === null || offer.unitsSold < offer.salesLimit) &&
      (!offer.endsAt || offer.endsAt > new Date()) &&
      // si la tienda ya creó otra oferta activa para el producto, no se pisa
      (await tx.offer.count({ where: { productId: offer.productId, status: 'ACTIVE', deletedAt: null } })) === 0
    ) {
      await tx.offer.update({ where: { id: offerId }, data: { status: 'ACTIVE' } });
    }
  }
}
