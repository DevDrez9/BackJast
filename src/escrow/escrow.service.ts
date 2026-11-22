import { ProductCacheService } from '../products/product-cache.service';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Processor, Process, InjectQueue } from '@nestjs/bull';
import type { Queue, Job } from 'bull';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { NotificationsService } from '../notifications/notifications.service';
import { IntentStatus, PaymentStatus, Prisma } from '@prisma/client';
import { decrypt } from '../utils/encryption.util';
import { resolveSellerTerms } from '../plans/commission.util';
import { PayoutFailureCode, payoutKey } from './payout-key.util';
import { TICKET_REASON_PREFIX } from '../support/ticket-origin.util';
import { orderCode } from '../common/utils/display-code.util';

@Processor('escrow')
@Injectable()
export class EscrowService implements OnModuleInit {
  private readonly logger = new Logger(EscrowService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsService: PaymentsService,
    private readonly paymentIntents: PaymentIntentsService,
    private readonly notificationsService: NotificationsService,
    @InjectQueue('escrow') private readonly escrowQueue: Queue,
    private readonly productCache: ProductCacheService,
  ) {}

  async onModuleInit() {
    // Programar crons recurrentes
    // Cada 10 min: con ESCROW_CONFIRMATION_HOURS=1 (staging) la liberación se ve sin esperar a la hora en punto
    await this.escrowQueue.removeRepeatable('releaseEscrowFunds', { cron: '0 * * * *' }).catch(() => undefined); // programación anterior
    await this.escrowQueue.add('releaseEscrowFunds', {}, { repeat: { cron: '*/10 * * * *' } });
    await this.escrowQueue.removeRepeatable('cancelAbandonedOrders', { cron: '*/15 * * * *' }).catch(() => undefined);
    await this.escrowQueue.add('cancelAbandonedOrders', {}, { repeat: { cron: '*/5 * * * *' } });
    await this.escrowQueue.add('releaseStuckEscrows', {}, { repeat: { cron: '0 2 * * *' } }); // Run daily at 2AM
    await this.escrowQueue.add('reconcileOrphanedStock', {}, { repeat: { cron: '0 3 * * *' } }); // Run daily at 3AM
  }

  @Process('reconcileOrphanedStock')
  async reconcileOrphanedStock(job: Job) {
    this.logger.log('Iniciando reconciliación de stock reservado huérfano...');
    
    // Iteramos por todos los productos (en lotes en la vida real, aquí todo para MVP)
    const products = await this.prisma.product.findMany({
      where: { stockReserved: { gt: 0 } },
      select: { id: true, stockReserved: true }
    });

    let corrected = 0;

    for (const prod of products) {
      const realReserved = await this.prisma.orderTicket.aggregate({
        where: {
          productId: prod.id,
          paymentStatus: 'AWAITING_QR'
        },
        _sum: { quantity: true }
      });

      const actualReserved = realReserved._sum.quantity || 0;

      if (actualReserved !== prod.stockReserved) {
        const diff = prod.stockReserved - actualReserved; // amount of orphaned reserved stock
        if (diff > 0) {
          await this.prisma.product.update({
            where: { id: prod.id },
            data: {
              stockReserved: actualReserved,
              stockAvailable: { increment: diff }
            }
          });
          await this.productCache.invalidate([prod.id]);
          corrected++;
          this.logger.warn(`Corregido stock huérfano para producto ${prod.id}. Diferencia devuelta: ${diff}`);
        } else if (diff < 0) {
           await this.prisma.product.update({
            where: { id: prod.id },
            data: {
              stockReserved: actualReserved
            }
          });
          await this.productCache.invalidate([prod.id]);
          corrected++;
          this.logger.warn(`Corregido stock huérfano negativo para producto ${prod.id}.`);
        }
      }
    }
    this.logger.log(`Reconciliación completa. ${corrected} productos corregidos.`);
  }

  @Process('releaseStuckEscrows')
  async releaseStuckEscrows(job: Job) {
    this.logger.log('Iniciando revisión de órdenes atascadas en Escrow...');

    // Local: 14 días sin entrega. Interciudad: días estimados de la ruta + 7.
    const LOCAL_DAYS = 14;
    const INTERCITY_MARGIN_DAYS = 7;
    const now = Date.now();
    const minDate = new Date(now - INTERCITY_MARGIN_DAYS * 24 * 60 * 60 * 1000);

    const candidates = await this.prisma.orderTicket.findMany({
      where: {
        paymentStatus: PaymentStatus.HELD_IN_ESCROW,
        fulfillmentMode: { not: 'COORDINATED' },
        confirmationDeadline: null,
        createdAt: { lte: minDate }
      },
      include: {
        buyer: { select: { userId: true } },
        product: { select: { seller: { select: { userId: true } } } },
        shipment: { select: { isIntercity: true, estimatedDays: true } },
      },
    });

    const stuckOrders = candidates.filter((o) => {
      const days = o.shipment?.isIntercity ? (o.shipment.estimatedDays || 0) + INTERCITY_MARGIN_DAYS : LOCAL_DAYS;
      return o.createdAt.getTime() <= now - days * 24 * 60 * 60 * 1000;
    });

    for (const order of stuckOrders) {
      try {
        // Disputa + ticket en la misma transacción: si el ticket no se puede
        // crear, la orden NO queda en DISPUTED sin ticket (antes pasaba porque
        // creatorId recibía el BuyerProfile.id en vez del User.id → FK fallaba
        // y el admin no tenía forma de resolver la disputa).
        const created = await this.prisma.$transaction(async (tx) => {
          const claim = await tx.orderTicket.updateMany({
            where: { id: order.id, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
            data: { paymentStatus: PaymentStatus.DISPUTED }
          });
          if (claim.count === 0) return false;

          await tx.supportTicket.create({
            data: {
              creatorId: order.buyer.userId, // creado en nombre del comprador
              entityType: 'ORDER',
              relatedEntityId: order.id,
              reason: `${TICKET_REASON_PREFIX.AUTO_DISPUTE}orden pagada sin entrega dentro del plazo esperado`,
              status: 'OPEN',
            }
          });
          return true;
        });
        if (!created) continue;
      } catch (err) {
        this.logger.error(`No se pudo auto-disputar la orden ${order.id}`, err);
        continue;
      }

      const message = `Se abrió una disputa automática del pedido ${orderCode(order.id)} porque no fue entregado a tiempo. Soporte revisará el caso.`;
      for (const userId of [order.buyer.userId, order.product.seller.userId]) {
        try {
          await this.notificationsService.createNotification(userId, 'Disputa automática abierta', message, 'ORDER', `/orders/${order.id}`);
        } catch (err) {
          this.logger.error(`Error enviando notificación de auto-disputa para la orden ${order.id}`, err);
        }
      }

      this.logger.log(`Orden ${order.id} auto-disputada por falta de entrega.`);
    }
  }

  async releaseNow(orderId: string, coordinated = false) {
    this.logger.log(`Liberación directa solicitada para orden ${orderId}`);
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      select: { payoutFailureCode: true },
    });

    const claim = await this.prisma.orderTicket.updateMany({
      where: coordinated
        ? { id: orderId, fulfillmentMode: 'COORDINATED', deliveryStatus: 'DELIVERED', paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: null }
        : { id: orderId, paymentStatus: { in: [PaymentStatus.HELD_IN_ESCROW, PaymentStatus.DISPUTED] } },
      data: {
        paymentStatus: PaymentStatus.PROCESSING_PAYOUT,
        ...this.clearFailure(order?.payoutFailureCode),
      }
    });

    if (claim.count === 0) {
      if (coordinated) return;
      throw new Error(`No se pudo liberar el pago para la orden ${orderId} (estado inválido o modificado)`);
    }

    try {
      await this.enqueuePayout(orderId);
    } catch (error) {
      if (coordinated) {
        await this.prisma.orderTicket.updateMany({
          where: { id: orderId, paymentStatus: PaymentStatus.PROCESSING_PAYOUT },
          data: { paymentStatus: PaymentStatus.HELD_IN_ESCROW },
        });
      }
      throw error;
    }
  }

  /**
   * Reintento manual (admin) de un pago a la tienda que quedó fallido.
   * - REJECTED: intento nuevo (clave nueva); la pasarela no movió dinero.
   * - GATEWAY_ERROR / NO_BANK_ACCOUNT: misma clave (la pasarela deduplica).
   * Devuelve false si la orden no está en ese estado.
   */
  async retryFailedPayout(orderId: string): Promise<boolean> {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      select: { paymentStatus: true, payoutFailedAt: true, payoutFailureCode: true },
    });
    if (!order || order.paymentStatus !== PaymentStatus.HELD_IN_ESCROW || !order.payoutFailedAt) return false;
    const claim = await this.prisma.orderTicket.updateMany({
      where: { id: orderId, paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: { not: null } },
      data: { paymentStatus: PaymentStatus.PROCESSING_PAYOUT, ...this.clearFailure(order.payoutFailureCode) },
    });
    if (claim.count === 0) return false;
    await this.enqueuePayout(orderId);
    return true;
  }

  /** Limpia la falla; si la pasarela había rechazado, abre un intento nuevo (clave nueva). */
  private clearFailure(code: string | null | undefined): Prisma.OrderTicketUpdateManyMutationInput {
    return {
      payoutFailedAt: null,
      payoutFailureCode: null,
      payoutFailureReason: null,
      ...(code === 'REJECTED' ? { payoutAttempt: { increment: 1 } } : {}),
    };
  }

  private async enqueuePayout(orderId: string) {
    await this.escrowQueue.add(
      'processPayout',
      { orderId },
      {
        attempts: 5,
        backoff: {
          type: 'exponential',
          delay: 5000,
        }
      }
    );
  }

  /**
   * Deja la orden retenida con la falla marcada: el cron ya no la toma (antes
   * volvía a HELD_IN_ESCROW con el plazo vencido y se reintentaba cada 10 min,
   * con la misma clave ya rechazada). Avisa a la tienda y al equipo.
   */
  async markPayoutFailed(orderId: string, code: PayoutFailureCode, reason: string) {
    const res = await this.prisma.orderTicket.updateMany({
      where: { id: orderId, paymentStatus: PaymentStatus.PROCESSING_PAYOUT },
      data: {
        paymentStatus: PaymentStatus.HELD_IN_ESCROW,
        payoutFailedAt: new Date(),
        payoutFailureCode: code,
        payoutFailureReason: reason.slice(0, 500),
      },
    });
    if (!res?.count) return false;
    await this.notifyPayoutFailure(orderId, code).catch((err) =>
      this.logger.error(`No se pudo avisar la falla del pago de la orden ${orderId}`, err),
    );
    return true;
  }

  private async notifyPayoutFailure(orderId: string, code: PayoutFailureCode) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      select: { product: { select: { seller: { select: { userId: true } } } } },
    });
    const sellerUserId = order?.product?.seller?.userId;
    if (sellerUserId && code !== 'GATEWAY_ERROR') {
      await this.notificationsService.createNotification(
        sellerUserId,
        code === 'NO_BANK_ACCOUNT' ? 'Configura tu cuenta bancaria' : 'Fallo en depósito de fondos',
        code === 'NO_BANK_ACCOUNT'
          ? `Tienes un pago pendiente del pedido ${orderCode(orderId)}. Configura tu cuenta bancaria para recibirlo; se enviará automáticamente.`
          : `El banco rechazó la transferencia del pedido ${orderCode(orderId)}. Revisa tu información bancaria: al actualizarla se vuelve a intentar.`,
        'PAYMENT',
      );
    }
    if (code !== 'NO_BANK_ACCOUNT') {
      const staff = await this.prisma.user.findMany({
        where: { roles: { hasSome: ['ADMIN'] }, status: 'ACTIVE', deletedAt: null },
        select: { id: true },
        take: 20,
      });
      for (const s of staff) {
        await this.notificationsService.createNotification(
          s.id,
          'Pago a tienda fallido',
          `El pago del pedido ${orderCode(orderId)} falló (${code}). Revísalo en /admin/orders?payoutFailed=true.`,
          'PAYMENT',
        );
      }
    }
  }

  @Process('releaseEscrowFunds')
  async releaseEscrowFunds(job: Job) {
    this.logger.log('Iniciando revisión de retenciones (Escrow)...');

    const now = new Date();

    // Buscar todas las órdenes retenidas donde el tiempo de gracia (24 h tras la entrega) ya expiró
    const pendingReleases = await this.prisma.orderTicket.findMany({
      where: {
        paymentStatus: PaymentStatus.HELD_IN_ESCROW,
        fulfillmentMode: { not: 'COORDINATED' },
        confirmationDeadline: { lte: now },
        payoutFailedAt: null, // los fallidos esperan cuenta nueva o reintento del admin
      },
    });

    for (const order of pendingReleases) {
      // Reclamación Atómica Local para evitar que múltiples crons o instancias lo tomen
      const claim = await this.prisma.orderTicket.updateMany({
        where: { id: order.id, paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: null },
        data: { paymentStatus: PaymentStatus.PROCESSING_PAYOUT }
      });
      if (claim.count === 0) continue; // Otra instancia ya lo procesó o cambió el estado

      // Encolar trabajo individual de payout con backoff exponencial
      await this.escrowQueue.add(
        'processPayout',
        { orderId: order.id },
        { 
          attempts: 5,
          backoff: {
            type: 'exponential',
            delay: 5000, // Empieza con 5s, luego 10s, 20s...
          }
        }
      );
    }
  }

  @Process('processPayout')
  async processPayout(job: Job<{ orderId: string }>) {
    const { orderId } = job.data;
    
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      include: {
        product: {
          include: { seller: true }
        }
      }
    });

    if (!order || order.paymentStatus !== PaymentStatus.PROCESSING_PAYOUT) return;

    try {
      const seller = order.product.seller;
      
      // 1. Calcular comisión
      const totalAmount = new Prisma.Decimal(order.totalAmount.toString());
      // % congelado al comprar; las órdenes antiguas (sin snapshot) usan el plan vigente
      const commissionPercentage = new Prisma.Decimal(
        (order.commissionPercentage ?? (await resolveSellerTerms(this.prisma, seller.id)).commissionPercentage).toString(),
      );
      const commissionAmount = totalAmount.mul(commissionPercentage).div(100);
      const netAmountToSeller = parseFloat(totalAmount.sub(commissionAmount).toFixed(2));

      this.logger.log(`Liberando fondos para orden ${order.id}. Neto: ${netAmountToSeller}`);

      // 2. Solicitar Payout
      const idempotencyKey = payoutKey(order.id, order.payoutAttempt);
      if (!seller.accountNumber) {
        // Sin cuenta no hay nada que reintentar: se marca y se envía solo al cargar la cuenta
        await this.markPayoutFailed(order.id, 'NO_BANK_ACCOUNT', `El vendedor ${seller.id} no tiene cuenta bancaria configurada`);
        this.logger.warn(`Payout de la orden ${order.id} en espera: la tienda no tiene cuenta bancaria`);
        return;
      }
      const destinationAccount = decrypt(seller.accountNumber);
      const destinationBankCode = seller.bankCode ? decrypt(seller.bankCode) : '0000';

      await this.paymentsService.createPayout(
        netAmountToSeller,
        idempotencyKey,
        destinationAccount,
        destinationBankCode,
        seller.storeName,
        '000000',
        `Pago de venta ORD-${order.id}`
      );

      try {
        await this.prisma.$transaction([
          this.prisma.paymentLog.create({
            data: {
              orderId: order.id,
              eventType: 'PAYOUT_INITIATED',
              amount: netAmountToSeller,
              idempotencyKey,
            }
          })
        ]);
      } catch (logErr: any) {
        // Reintento de Bull con la misma clave: el log ya existe (no es un error del pago)
        if (logErr?.code !== 'P2002') throw logErr;
      }
      this.logger.log(`Payout solicitado al gateway para orden ${order.id} (${idempotencyKey})`);
    } catch (error) {
      this.logger.error(`Error al procesar payout para orden ${order.id}`, error);

      // Último intento de la cola: queda retenida y MARCADA como fallida. El cron
      // ya no la toma; el admin la reintenta con la misma clave (la pasarela deduplica).
      if (job.attemptsMade >= (job.opts.attempts || 1) - 1) {
        await this.markPayoutFailed(order.id, 'GATEWAY_ERROR', (error as Error)?.message ?? 'Error de la pasarela');
      }
      throw error; // Lanzar para activar el backoff
    }
  }

  @Process('releaseUnpaid')
  async releaseUnpaid(job: Job<{ intentId: string }>) {
    await this.paymentIntents.releaseUnpaid(job.data.intentId);
  }

  @Process('cancelAbandonedOrders')
  async cancelAbandonedOrders(job: Job) {
    this.logger.log('Iniciando limpieza de órdenes abandonadas...');
    const now = new Date();

    // QR único por checkout/destacado: se libera el intent completo
    // (órdenes → REFUNDED sin cobro, stock de vuelta, destacado cancelado).
    const abandoned = await this.prisma.paymentIntent.findMany({
      where: { status: IntentStatus.AWAITING_PAYMENT, qrExpiresAt: { lt: now } },
      select: { id: true },
    });

    let released = 0;
    for (const intent of abandoned) {
      try {
        if (await this.paymentIntents.releaseUnpaid(intent.id)) released++;
      } catch (err) {
        this.logger.error(`No se pudo liberar el intent vencido ${intent.id}`, err as any);
      }
    }
    if (released > 0) {
      this.logger.log(`Limpieza de QRs completada. Se liberaron ${released} pagos vencidos.`);
    }

    // Limpieza de QRs de suscripción abandonados
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const abandonedSubs = await this.prisma.paymentLog.findMany({
      where: {
        eventType: 'SUBSCRIPTION_PENDING',
        createdAt: { lt: oneHourAgo }
      }
    });

    if (abandonedSubs.length > 0) {
      for (const sub of abandonedSubs) {
        await this.prisma.paymentLog.update({
          where: { id: sub.id },
          data: { eventType: 'SUBSCRIPTION_EXPIRED' }
        });
      }
      this.logger.log(`Limpieza de suscripciones completada. Se cancelaron ${abandonedSubs.length} intentos expirados.`);
    }
  }
}

