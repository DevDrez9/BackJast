import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { IntentStatus, PaymentPurpose, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FeaturedService } from '../featured/featured.service';
import { SubscriptionsService } from '../plans/subscriptions.service';
import { sanitizeText } from '../common/utils/content-filter.util';
import { CheckoutSettlementService, ReceivedPayment } from './checkout-settlement.service';
import { formatBs } from '../common/utils/money-format.util';

/** Horas después del vencimiento del QR en que un pago todavía recupera la compra. */
export const LATE_PAYMENT_RECOVERY_HOURS = Number(process.env.LATE_PAYMENT_RECOVERY_HOURS) || 48;
/** Días que tiene el usuario para reportar que pagó un QR vencido. */
export const LATE_PAYMENT_CLAIM_DAYS = Number(process.env.LATE_PAYMENT_CLAIM_DAYS) || 7;

export type LatePaymentResult = 'CONFIRMED' | 'RECOVERED' | 'REFUNDED' | 'REFUND_FAILED' | 'ALREADY_PROCESSED';

const LATE_EVENTS = ['LATE_PAYMENT_RECOVERED', 'LATE_PAYMENT_REFUNDED', 'LATE_PAYMENT_REFUND_FAILED'];

const VERIFY_MESSAGES: Record<LatePaymentResult, string> = {
  CONFIRMED: 'Pago confirmado: la compra quedó pagada',
  RECOVERED: 'Pago verificado: la compra vencida se recuperó',
  REFUNDED: 'Pago verificado: no se pudo recuperar la compra y se devolvió el dinero',
  REFUND_FAILED: 'Pago verificado, pero la devolución falló: gestionarla a mano en la pasarela',
  ALREADY_PROCESSED: 'Este pago ya había sido procesado',
};

type IntentLike = {
  id: string;
  status: IntentStatus;
  purpose: PaymentPurpose;
  totalAmount: Prisma.Decimal;
  qrExpiresAt: Date;
  buyerId: string | null;
  sellerId: string | null;
};

export interface ReportPaymentInput {
  reference?: string;
  receiptUrl?: string;
  note?: string;
}

export interface VerifyPaymentInput {
  reference: string;
  amount: number;
  note?: string;
  /** true = no recuperar la compra: devolver el dinero directamente. */
  refundOnly?: boolean;
}

/**
 * Pagos que llegan cuando el QR ya venció (o el comprador lo canceló).
 *
 * Antes el dinero simplemente se devolvía. Ahora:
 * 1. Si llega el webhook tarde, o un admin verifica el pago a mano, y el QR
 *    venció hace menos de LATE_PAYMENT_RECOVERY_HOURS, se RECUPERA la compra
 *    (checkout o destacado) siempre que los productos sigan disponibles.
 * 2. Si no se puede recuperar (cancelado, fuera de plazo, sin stock, monto
 *    distinto, o el admin elige refundOnly) se DEVUELVE el dinero.
 * 3. Si el webhook nunca llega, el comprador (o la tienda, en un destacado)
 *    reporta el pago del ÚLTIMO QR vencido con su comprobante; un admin lo
 *    revisa en la pasarela y lo verifica a mano (paso 1) o lo rechaza.
 * Todo es idempotente por referencia de pago (PaymentLog.idempotencyKey).
 */
@Injectable()
export class LatePaymentService {
  private readonly logger = new Logger(LatePaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsService: PaymentsService,
    private readonly notificationsService: NotificationsService,
    private readonly settlement: CheckoutSettlementService,
    private readonly featuredService: FeaturedService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  private async notify(userId: string | null | undefined, title: string, message: string, link = '/orders') {
    if (!userId) return;
    try {
      await this.notificationsService.createNotification(userId, title, message, 'PAYMENT', link);
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}: ${title}`, err as any);
    }
  }

  /** Usuario dueño del intent: el comprador (checkout) o la tienda (destacado). */
  private async ownerUserId(intent: { buyerId: string | null; sellerId: string | null }): Promise<string | null> {
    if (intent.buyerId) {
      const buyer = await this.prisma.buyerProfile.findUnique({ where: { id: intent.buyerId }, select: { userId: true } });
      return buyer?.userId ?? null;
    }
    if (intent.sellerId) {
      const seller = await this.prisma.sellerProfile.findUnique({ where: { id: intent.sellerId }, select: { userId: true } });
      return seller?.userId ?? null;
    }
    return null;
  }

  /** ¿El pago tardío todavía puede recuperar la compra? */
  canRecover(intent: Pick<IntentLike, 'status' | 'qrExpiresAt'>, now = new Date()): boolean {
    return (
      intent.status === IntentStatus.EXPIRED &&
      now.getTime() - intent.qrExpiresAt.getTime() <= LATE_PAYMENT_RECOVERY_HOURS * 60 * 60 * 1000
    );
  }

  /**
   * Procesa un pago recibido para un intent EXPIRED o CANCELLED: lo recupera
   * si se puede o lo devuelve. Idempotente por referencia.
   */
  async handleLatePayment(intent: IntentLike, payment: ReceivedPayment, opts: { refundOnly?: boolean } = {}): Promise<LatePaymentResult> {
    const key = `late-payment-${intent.id}-${payment.reference}`;
    const already = await this.prisma.paymentLog.findUnique({ where: { idempotencyKey: key } });
    if (already) {
      this.logger.warn(`Pago tardío del intent ${intent.id} (${payment.reference}) ya había sido procesado`);
      return 'ALREADY_PROCESSED';
    }

    const amount = new Prisma.Decimal(payment.amount?.toString() || '0');
    const amountMatches = amount.equals(intent.totalAmount);
    let refundReason = 'pago recibido para un QR vencido o cancelado';

    if (!opts.refundOnly && amountMatches && this.canRecover(intent)) {
      const revived =
        intent.purpose === PaymentPurpose.FEATURED
          ? await this.featuredService.reviveExpired(intent.id, {
              transactionId: intent.id,
              bankReference: payment.reference,
              amount: Number(amount),
            })
          : intent.purpose === PaymentPurpose.SUBSCRIPTION
            ? await this.subscriptions.reviveExpired(intent.id, { reference: payment.reference, amount, raw: payment.raw })
            : await this.settlement.reviveExpired(intent.id, payment);

      if (revived.ok) {
        try {
          await this.prisma.paymentLog.create({
            data: {
              paymentIntentId: intent.id,
              eventType: 'LATE_PAYMENT_RECOVERED',
              amount,
              providerRef: payment.reference,
              idempotencyKey: key,
              rawPayload: { source: payment.source, verifiedBy: payment.verifiedBy ?? null, payload: (payment.raw ?? null) as any },
            },
          });
        } catch (err) {
          this.logger.error(`Pago tardío del intent ${intent.id} recuperado, pero no se pudo registrar el log`, err as any);
        }
        this.logger.log(`Pago tardío del intent ${intent.id} recuperado (${payment.source})`);
        return 'RECOVERED';
      }
      if (revived.reason === 'NOT_EXPIRED') {
        // Otro proceso lo recuperó/cambió en paralelo: no tocar el dinero
        return 'ALREADY_PROCESSED';
      }
      refundReason = (revived as { detail?: string }).detail ?? 'la compra ya no se pudo recuperar';
    } else if (!amountMatches) {
      refundReason = `el monto pagado (${formatBs(amount)}) no coincide con el total (${formatBs(intent.totalAmount)})`;
    } else if (intent.status === IntentStatus.CANCELLED) {
      refundReason = 'el pago fue cancelado antes de pagarse';
    } else if (!opts.refundOnly) {
      refundReason = `el pago llegó más de ${LATE_PAYMENT_RECOVERY_HOURS} h después de vencer el QR`;
    }

    let eventType: 'LATE_PAYMENT_REFUNDED' | 'LATE_PAYMENT_REFUND_FAILED' = 'LATE_PAYMENT_REFUNDED';
    try {
      await this.paymentsService.createRefund(
        intent.id,
        Number(amount.toFixed(2)),
        `Devolución automática: ${refundReason} (${intent.id})`,
        `refund-${key}`,
      );
    } catch (err) {
      eventType = 'LATE_PAYMENT_REFUND_FAILED';
      this.logger.error(`No se pudo devolver el pago tardío del intent ${intent.id}. Requiere acción manual.`, err as any);
    }
    try {
      await this.prisma.paymentLog.create({
        data: {
          paymentIntentId: intent.id,
          eventType,
          amount,
          providerRef: payment.reference,
          idempotencyKey: key,
          rawPayload: { source: payment.source, verifiedBy: payment.verifiedBy ?? null, reason: refundReason, payload: (payment.raw ?? null) as any },
        },
      });
    } catch (err) {
      this.logger.error(`No se pudo registrar el pago tardío del intent ${intent.id}`, err as any);
    }

    const owner = await this.ownerUserId(intent);
    await this.notify(
      owner,
      eventType === 'LATE_PAYMENT_REFUNDED' ? 'Pago devuelto' : 'Pago recibido para una orden cancelada',
      eventType === 'LATE_PAYMENT_REFUNDED'
        ? `Recibimos tu pago, pero no pudimos completar la compra (${refundReason}). El monto fue devuelto.`
        : `Recibimos tu pago, pero no pudimos completar la compra (${refundReason}). Soporte gestionará la devolución.`,
    );
    return eventType === 'LATE_PAYMENT_REFUNDED' ? 'REFUNDED' : 'REFUND_FAILED';
  }

  // ----------------------------------------------------------- reporte del usuario

  private async loadOwnedIntent(userId: string, intentId: string) {
    const intent = await this.prisma.paymentIntent.findUnique({
      where: { id: intentId },
      include: { buyer: { select: { userId: true } }, seller: { select: { userId: true } } },
    });
    if (!intent) throw new NotFoundException('Pago no encontrado');
    const ownerId = intent.purpose === PaymentPurpose.CHECKOUT ? intent.buyer?.userId : intent.seller?.userId;
    if (ownerId !== userId) throw new ForbiddenException('Este pago no es tuyo');
    return intent;
  }

  /** Último QR vencido del usuario (compra o destacado) y si todavía puede reportarlo. */
  async lastExpired(userId: string) {
    const intent = await this.prisma.paymentIntent.findFirst({
      where: {
        status: { in: [IntentStatus.EXPIRED, IntentStatus.CANCELLED] },
        OR: [
          { purpose: PaymentPurpose.CHECKOUT, buyer: { userId } },
          { purpose: { in: [PaymentPurpose.FEATURED, PaymentPurpose.SUBSCRIPTION] }, seller: { userId } },
        ],
      },
      orderBy: { qrExpiresAt: 'desc' },
      select: {
        id: true,
        purpose: true,
        status: true,
        totalAmount: true,
        qrExpiresAt: true,
        createdAt: true,
        orders: { select: { id: true, quantity: true, product: { select: { id: true, title: true, imageUrls: true } } } },
      },
    });
    if (!intent) return { intent: null, canReport: false, reason: 'No tienes pagos vencidos' };
    const check = await this.reportBlocker(intent);
    return { intent, canReport: !check, reason: check };
  }

  /** Motivo por el que NO se puede reportar el pago, o null si se puede. */
  private async reportBlocker(intent: { id: string; status: IntentStatus; qrExpiresAt: Date }): Promise<string | null> {
    if (intent.status === IntentStatus.PAID || intent.status === IntentStatus.PARTIALLY_REFUNDED || intent.status === IntentStatus.REFUNDED) {
      return 'Este pago ya fue confirmado';
    }
    if (intent.status === IntentStatus.AWAITING_PAYMENT) {
      return 'El QR todavía está vigente: el pago se confirma solo en unos segundos';
    }
    if (Date.now() - intent.qrExpiresAt.getTime() > LATE_PAYMENT_CLAIM_DAYS * 24 * 60 * 60 * 1000) {
      return `Pasaron más de ${LATE_PAYMENT_CLAIM_DAYS} días desde que venció el QR. Escríbenos a soporte`;
    }
    const processed = await this.prisma.paymentLog.findFirst({ where: { paymentIntentId: intent.id, eventType: { in: LATE_EVENTS } } });
    if (processed) return 'Ya procesamos un pago para este QR';
    const open = await this.prisma.supportTicket.findFirst({
      where: { entityType: 'PAYMENT', relatedEntityId: intent.id, status: { in: ['OPEN', 'IN_PROGRESS'] }, deletedAt: null },
    });
    if (open) return 'Ya reportaste este pago; soporte lo está revisando';
    return null;
  }

  /**
   * El usuario dice que pagó un QR que ya venció y no se confirmó. Solo se
   * acepta para su ÚLTIMO QR vencido y dentro de LATE_PAYMENT_CLAIM_DAYS.
   * Crea un ticket de soporte (entityType PAYMENT) para verificación manual.
   */
  async reportPayment(userId: string, intentId: string, input: ReportPaymentInput) {
    const intent = await this.loadOwnedIntent(userId, intentId);

    const blocker = await this.reportBlocker(intent);
    if (blocker) throw new BadRequestException(blocker);

    const latest = await this.prisma.paymentIntent.findFirst({
      where: {
        status: { in: [IntentStatus.EXPIRED, IntentStatus.CANCELLED] },
        purpose: intent.purpose,
        ...(intent.purpose === PaymentPurpose.CHECKOUT ? { buyerId: intent.buyerId } : { sellerId: intent.sellerId }),
      },
      orderBy: { qrExpiresAt: 'desc' },
      select: { id: true },
    });
    if (latest?.id !== intent.id) {
      throw new BadRequestException('Solo puedes reportar el pago de tu último QR vencido. Para pagos anteriores escríbenos a soporte');
    }

    const parts = [
      `Pago reportado de un QR vencido por ${formatBs(intent.totalAmount)}.`,
      input.reference ? `Referencia: ${input.reference}.` : null,
      input.note ? `Nota: ${input.note}` : null,
    ].filter(Boolean);

    const ticket = await this.prisma.supportTicket.create({
      data: {
        creatorId: userId,
        entityType: 'PAYMENT',
        relatedEntityId: intent.id,
        reason: sanitizeText(parts.join(' ')),
        imageUrls: input.receiptUrl ? [input.receiptUrl] : [],
        reference: input.reference ? sanitizeText(input.reference) : null,
        receiptUrl: input.receiptUrl ?? null,
        note: input.note ? sanitizeText(input.note) : null,
      },
    });

    await this.notify(userId, 'Recibimos tu reporte de pago', 'Verificaremos tu pago con la pasarela y te avisaremos.', '/support');
    const staff = await this.prisma.user.findMany({
      where: { roles: { hasSome: [Role.ADMIN, Role.SUPPORT] }, status: 'ACTIVE', deletedAt: null },
      select: { id: true },
      take: 50,
    });
    for (const s of staff) {
      await this.notify(s.id, 'Pago por verificar', `Un usuario reportó haber pagado el QR vencido ${intent.id}.`, `/admin/payment-intents/${intent.id}`);
    }
    return { ticketId: ticket.id, paymentIntentId: intent.id, status: ticket.status };
  }

  // -------------------------------------------------------------- admin

  /** Detalle para que el admin compare con la pasarela antes de verificar. */
  async adminDetail(intentId: string) {
    const intent = await this.prisma.paymentIntent.findUnique({
      where: { id: intentId },
      include: {
        buyer: { select: { id: true, userId: true, user: { select: { email: true, phone: true } } } },
        seller: { select: { id: true, userId: true, storeName: true } },
        orders: { select: { id: true, quantity: true, totalAmount: true, paymentStatus: true, product: { select: { id: true, title: true, stockAvailable: true, status: true } } } },
        featuredPlacement: { select: { id: true, status: true, days: true, startsAt: true, endsAt: true } },
        paymentLogs: { orderBy: { createdAt: 'asc' }, select: { eventType: true, amount: true, providerRef: true, createdAt: true } },
      },
    });
    if (!intent) throw new NotFoundException('Pago no encontrado');
    const { qrCodeUrl, ...rest } = intent;
    const tickets = await this.prisma.supportTicket.findMany({
      where: { entityType: 'PAYMENT', relatedEntityId: intentId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return {
      ...rest,
      canRecover: this.canRecover(intent),
      recoveryHours: LATE_PAYMENT_RECOVERY_HOURS,
      reports: tickets,
    };
  }

  /**
   * El admin comprobó en la pasarela que el pago entró. Si el intent aún
   * esperaba pago (webhook perdido), se confirma normal; si estaba vencido o
   * cancelado, se recupera la compra o se devuelve el dinero.
   */
  async verifyManually(adminId: string, intentId: string, input: VerifyPaymentInput) {
    const reference = input.reference.trim();
    if (!reference) throw new BadRequestException('Indica la referencia del pago en la pasarela');

    const intent = await this.prisma.paymentIntent.findUnique({ where: { id: intentId } });
    if (!intent) throw new NotFoundException('Pago no encontrado');

    const payment: ReceivedPayment = {
      amount: input.amount,
      reference,
      logKey: `manual-${intentId}-${reference}`,
      source: 'MANUAL',
      verifiedBy: adminId,
      raw: { note: input.note ?? null },
    };

    let result: LatePaymentResult;
    if (intent.status === IntentStatus.AWAITING_PAYMENT && !input.refundOnly) {
      if (!new Prisma.Decimal(input.amount).equals(intent.totalAmount)) {
        throw new BadRequestException(`El monto no coincide con el total del QR (${formatBs(intent.totalAmount)})`);
      }
      const confirmed =
        intent.purpose === PaymentPurpose.FEATURED
          ? await this.featuredService.handlePaid(intent.id, { transactionId: intent.id, bankReference: reference, amount: input.amount })
          : intent.purpose === PaymentPurpose.SUBSCRIPTION
            ? await this.subscriptions.handlePaid(intent.id, { reference, amount: input.amount, raw: payment.raw })
            : await this.settlement.confirmPayment(intent.id, payment);
      if (confirmed === 'PAID') {
        result = 'CONFIRMED';
      } else if (confirmed === 'FAILED') {
        throw new BadRequestException('No se pudo confirmar el pago. Revisa los logs e intenta de nuevo');
      } else {
        // Cambió en paralelo (venció o llegó el webhook): se reevalúa
        const fresh = await this.prisma.paymentIntent.findUnique({ where: { id: intentId } });
        if (!fresh || (fresh.status !== IntentStatus.EXPIRED && fresh.status !== IntentStatus.CANCELLED)) {
          result = 'ALREADY_PROCESSED';
        } else {
          result = await this.handleLatePayment(fresh, payment);
        }
      }
    } else if (intent.status === IntentStatus.EXPIRED || intent.status === IntentStatus.CANCELLED) {
      // Un error de tipeo en el monto no debe disparar un reembolso: si no
      // coincide, el admin tiene que pedir la devolución explícitamente.
      if (!new Prisma.Decimal(input.amount).equals(intent.totalAmount) && !input.refundOnly) {
        throw new BadRequestException(
          `El monto no coincide con el total del QR (${formatBs(intent.totalAmount)}). ` +
            'Si el cliente pagó otro monto, usa refundOnly=true para devolvérselo',
        );
      }
      result = await this.handleLatePayment(intent, payment, { refundOnly: input.refundOnly });
    } else {
      throw new BadRequestException(
        intent.status === IntentStatus.AWAITING_PAYMENT
          ? 'El QR todavía está vigente: para devolver primero debe vencer o cancelarse'
          : 'Este pago ya fue confirmado',
      );
    }

    const now = new Date();
    await this.prisma.supportTicket.updateMany({
      where: { entityType: 'PAYMENT', relatedEntityId: intentId, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      data: {
        status: 'RESOLVED',
        supportAgentId: adminId,
        resolutionAction: `PAYMENT_${result === 'REFUND_FAILED' ? 'REFUND_FAILED' : result}`,
        resolutionNote: input.note ? sanitizeText(input.note) : VERIFY_MESSAGES[result],
        resolvedAt: now,
        ...(result === 'REFUNDED' ? { refundedAmount: new Prisma.Decimal(input.amount) } : {}),
      },
    });
    const fresh = await this.prisma.paymentIntent.findUnique({ where: { id: intentId } });
    const { qrCodeUrl, providerRef, ...publicIntent } = fresh!;
    return { paymentIntentId: intentId, result, message: VERIFY_MESSAGES[result], intent: publicIntent };
  }

  /** El admin no encontró el pago en la pasarela: cierra los reportes y avisa. */
  async rejectReport(adminId: string, intentId: string, reason: string) {
    const tickets = await this.prisma.supportTicket.findMany({
      where: { entityType: 'PAYMENT', relatedEntityId: intentId, status: { in: ['OPEN', 'IN_PROGRESS'] } },
    });
    if (tickets.length === 0) throw new NotFoundException('No hay reportes abiertos para este pago');
    await this.prisma.supportTicket.updateMany({
      where: { id: { in: tickets.map((t) => t.id) } },
      data: {
        status: 'CLOSED',
        supportAgentId: adminId,
        resolutionAction: 'PAYMENT_REJECTED',
        resolutionNote: sanitizeText(reason),
        resolvedAt: new Date(),
      },
    });
    for (const t of tickets) {
      await this.notify(t.creatorId, 'No encontramos tu pago', `Revisamos la pasarela y no encontramos el pago: ${sanitizeText(reason)}`, '/support');
    }
    return { message: 'Reporte rechazado', paymentIntentId: intentId, closedTickets: tickets.length };
  }
}
