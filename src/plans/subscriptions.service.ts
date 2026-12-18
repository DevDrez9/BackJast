import { invalidateStore } from './invalidate-store';
import { MeiliSearchService } from '../search/meili-search.service';
import { ProductCacheService } from '../products/product-cache.service';

import { PLAN_BENEFIT_SELECT, planBenefits } from './plan-benefits.util';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  BillingPeriod,
  IntentStatus,
  PaymentPurpose,
  Prisma,
  SellerSubscriptionStatus as SubStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentIntentsService, money } from '../payments/payment-intents.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { emitPaymentConfirmed } from '../common/realtime/realtime-events';
import { COMMISSION_SUB_STATUSES, resolveSellerTerms } from './commission.util';
import { SUBSCRIPTION_GRACE_DAYS, addMonths, monthlyEquivalent, periodEnd } from './period.util';
import { LAUNCH_TRIAL_MONTHS, TRIAL_NOTE, grantLaunchTrial, trialOpen } from './launch-trial.util';
import { AssignPlanDto, ListSubscriptionsQueryDto, UpdateMySubscriptionDto } from './dto/plans.dto';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Pago recibido para un QR de suscripción (webhook o verificación manual). */
export interface SubscriptionPayment {
  reference: string;
  amount: Prisma.Decimal.Value;
  raw?: unknown;
}

type Tx = Prisma.TransactionClient;
type SubRow = Prisma.SellerSubscriptionGetPayload<{ include: { plan: true; planOption: true } }>;

const SUB_INCLUDE = {
  plan: { select: { id: true, code: true, name: true, salesLimitPerPeriod: true, activeProductsLimit: true } },
  planOption: { select: { id: true, billingPeriod: true, price: true, commissionPercentage: true, isActive: true } },
  scheduledPlanOption: { select: { id: true, billingPeriod: true, price: true, commissionPercentage: true, plan: { select: { id: true, code: true, name: true } } } },
} satisfies Prisma.SellerSubscriptionInclude;

/**
 * Suscripciones de las tiendas.
 *
 * - Suscribirse a una opción paga crea la suscripción en PENDING_PAYMENT y un
 *   QR (PaymentIntent SUBSCRIPTION). Al pagarse queda ACTIVE con el precio y la
 *   comisión congelados, y la tienda pasa a ese plan. Si tenía otra suscripción
 *   vigente, se reemplaza (subir de plan es inmediato, sin prorrateo).
 * - Bajar de plan (precio mensual equivalente menor) se programa para el fin
 *   del período.
 * - Con QR no hay débito automático: 7 y 1 día antes se avisa; al vencer sin
 *   pago pasa a GRACE (mantiene la comisión) y al terminar la gracia a EXPIRED,
 *   y la tienda cae al plan de respaldo (o al plan por defecto).
 * - Renovar extiende desde el fin del período, no desde el día del pago.
 */
@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentIntents: PaymentIntentsService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly realtime?: RealtimeHub,
    @Optional() private readonly search?: MeiliSearchService,
    @Optional() private readonly productCache?: ProductCacheService,
  ) {}

  private async refreshCatalog(sellerId: string | null) {
    if (!sellerId) return;
    invalidateStore(this.prisma, sellerId);
    await Promise.all([this.search?.syncStore(sellerId), this.productCache?.invalidateStore(sellerId)]);
  }

  private async notify(userId: string | null | undefined, title: string, message: string) {
    if (!userId) return;
    try {
      await this.notifications.createNotification(userId, title, message, 'PAYMENT', '/stores/me/subscription');
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}: ${title}`, err as any);
    }
  }

  private async sellerOf(userId: string) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!seller || seller.deletedAt) throw new ForbiddenException('Perfil de vendedor no encontrado');
    return seller;
  }

  private async liveIntent(subscriptionId: string) {
    return this.prisma.paymentIntent.findFirst({
      where: { subscriptionId, status: IntentStatus.AWAITING_PAYMENT, qrExpiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
  }

  private intentView(intent: { id: string; totalAmount: Prisma.Decimal; qrCodeUrl: string; qrExpiresAt: Date; status: IntentStatus } | null) {
    if (!intent) return null;
    return {
      paymentIntentId: intent.id,
      amount: intent.totalAmount,
      status: intent.status,
      qrData: { qrImageBase64: intent.qrCodeUrl, expirationDate: intent.qrExpiresAt },
    };
  }

  // ------------------------------------------------------------------ tienda

  /** Plan vigente, comisión, suscripción actual, pendiente y planes disponibles. */
  async getMine(userId: string) {
    const seller = await this.sellerOf(userId);
    const [terms, current, pending] = await Promise.all([
      resolveSellerTerms(this.prisma, seller.id),
      this.prisma.sellerSubscription.findFirst({
        where: { sellerId: seller.id, status: { in: COMMISSION_SUB_STATUSES } },
        orderBy: { currentPeriodEnd: 'desc' },
        include: SUB_INCLUDE,
      }),
      this.prisma.sellerSubscription.findFirst({
        where: { sellerId: seller.id, status: SubStatus.PENDING_PAYMENT },
        orderBy: { createdAt: 'desc' },
        include: SUB_INCLUDE,
      }),
    ]);
    const renewalIntent = current ? await this.liveIntent(current.id) : null;
    const pendingIntent = pending ? await this.liveIntent(pending.id) : null;
    // Beneficios del plan VIGENTE (el de `terms`), no del planId guardado en la tienda (BB1)
    const plan = terms.planId
      ? await this.prisma.subscriptionPlan.findUnique({ where: { id: terms.planId }, select: PLAN_BENEFIT_SELECT })
      : (await this.prisma.sellerProfile.findUnique({ where: { id: seller.id }, select: { plan: { select: PLAN_BENEFIT_SELECT } } }))?.plan;
    return {
      terms,
      // Beneficios del plan vigente (reporte de ganancias, destacado cada N ventas, lives próximamente)
      benefits: planBenefits(plan),
      current: current ? { ...current, renewalPayment: this.intentView(renewalIntent) } : null,
      pending: pending ? { ...pending, payment: this.intentView(pendingIntent) } : null,
    };
  }

  /**
   * Elegir una opción de plan. NONE: cambia el plan al instante (o al fin del
   * período si hay una suscripción paga vigente). Paga: genera el QR; si baja
   * de plan respecto a la suscripción vigente se programa para el fin del período.
   */
  async subscribe(userId: string, planOptionId: string) {
    const seller = await this.sellerOf(userId);
    const option = await this.prisma.planOption.findUnique({ where: { id: planOptionId }, include: { plan: true } });
    if (!option || !option.isActive || !option.plan.isActive || option.plan.deletedAt || !option.plan.isPublic) {
      throw new NotFoundException('Opción de plan no disponible');
    }
    const current = await this.prisma.sellerSubscription.findFirst({
      where: { sellerId: seller.id, status: { in: COMMISSION_SUB_STATUSES } },
      orderBy: { currentPeriodEnd: 'desc' },
    });

    if (current && current.planOptionId === option.id) {
      throw new BadRequestException('Ya tienes esta suscripción. Para extenderla usa "Renovar".');
    }

    const isDowngrade =
      !!current && monthlyEquivalent(option.price, option.billingPeriod).lt(monthlyEquivalent(current.priceSnapshot, current.billingPeriod));

    if (current && isDowngrade) {
      await this.prisma.sellerSubscription.update({
        where: { id: current.id },
        data: { scheduledPlanOptionId: option.id, cancelAtPeriodEnd: true },
      });
      invalidateStore(this.prisma, seller.id);
      return {
        message: `El cambio a "${option.plan.name}" se aplicará al terminar tu período actual (${current.currentPeriodEnd?.toISOString().slice(0, 10)}).`,
        scheduled: true,
        payment: null,
      };
    }

    if (option.billingPeriod === BillingPeriod.NONE) {
      await this.prisma.sellerProfile.update({ where: { id: seller.id }, data: { planId: option.planId } });
      await this.refreshCatalog(seller.id);
      return { message: `Ahora estás en el plan "${option.plan.name}"`, scheduled: false, payment: null };
    }

    return this.createPending(seller.id, option, null, null);
  }

  /** Crea la suscripción pendiente + su QR (reutiliza el QR vigente de la misma opción). */
  private async createPending(
    sellerId: string,
    option: Prisma.PlanOptionGetPayload<{ include: { plan: true } }>,
    assignedById: string | null,
    note: string | null,
  ) {
    const previous = await this.prisma.sellerSubscription.findFirst({
      where: { sellerId, status: SubStatus.PENDING_PAYMENT },
      orderBy: { createdAt: 'desc' },
    });
    let previousLive: Awaited<ReturnType<SubscriptionsService['liveIntent']>> | null = null;
    if (previous) {
      previousLive = await this.liveIntent(previous.id);
      if (previous.planOptionId === option.id && previousLive) {
        return { message: 'Ya tienes un pago pendiente para este plan. Escanea el QR.', scheduled: false, subscriptionId: previous.id, payment: this.intentView(previousLive) };
      }
    }

    // QR primero: si la pasarela falla (502) no se toca nada; la pendiente
    // anterior y su QR siguen vigentes y no queda una suscripción sin pago.
    const description = `Plan ${option.plan.name} (${option.billingPeriod === BillingPeriod.ANNUAL ? 'anual' : 'mensual'})`;
    const qr = await this.requestQr(option.price, description);

    if (previous) {
      // Otra opción: se cancela la pendiente anterior (y su QR, si sigue vivo)
      if (previousLive) await this.paymentIntents.releaseUnpaid(previousLive.id, 'CANCELLED');
      await this.prisma.sellerSubscription.updateMany({
        where: { id: previous.id, status: SubStatus.PENDING_PAYMENT },
        data: { status: SubStatus.CANCELLED, cancelledAt: new Date() },
      });
    }

    const subscription = await this.prisma.sellerSubscription.create({
      data: {
        sellerId,
        planId: option.planId,
        planOptionId: option.id,
        billingPeriod: option.billingPeriod,
        priceSnapshot: option.price,
        commissionSnapshot: option.commissionPercentage,
        status: SubStatus.PENDING_PAYMENT,
        assignedById,
        note,
      },
    });
    invalidateStore(this.prisma, sellerId);
    const intent = await this.saveIntent(sellerId, subscription.id, qr);
    return { message: 'Pendiente de pago. Escanea el QR.', scheduled: false, subscriptionId: subscription.id, payment: this.intentView(intent) };
  }

  /** Pide el QR a la pasarela (sin escribir nada todavía). */
  private async requestQr(amount: Prisma.Decimal.Value, description: string) {
    const id = randomUUID();
    const value = money(amount);
    const qr = await this.paymentIntents.generateQr(id, value, description, 'subscription');
    return { id, value, qrCodeUrl: qr.qrCodeUrl, qrExpiresAt: qr.qrExpiresAt };
  }

  private async saveIntent(
    sellerId: string,
    subscriptionId: string,
    qr: { id: string; value: Prisma.Decimal; qrCodeUrl: string; qrExpiresAt: Date },
  ) {
    const intent = await this.prisma.paymentIntent.create({
      data: {
        id: qr.id,
        purpose: PaymentPurpose.SUBSCRIPTION,
        sellerId,
        subscriptionId,
        itemsAmount: qr.value,
        totalAmount: qr.value,
        qrCodeUrl: qr.qrCodeUrl,
        qrExpiresAt: qr.qrExpiresAt,
      },
    });
    await this.paymentIntents.scheduleRelease?.(qr.id, qr.qrExpiresAt);
    return intent;
  }

  /** Opción vigente para renovar: la activa del mismo plan y período (el precio pudo cambiar). */
  private async renewalOption(sub: { planId: string; billingPeriod: BillingPeriod; planOptionId: string }) {
    return this.prisma.planOption.findFirst({
      where: { planId: sub.planId, billingPeriod: sub.billingPeriod, isActive: true, plan: { isActive: true, deletedAt: null } },
      orderBy: { createdAt: 'desc' },
      include: { plan: true },
    });
  }

  /** QR para renovar la suscripción vigente (o en gracia). */
  async renew(userId: string) {
    const seller = await this.sellerOf(userId);
    const sub = await this.prisma.sellerSubscription.findFirst({
      where: { sellerId: seller.id, status: { in: COMMISSION_SUB_STATUSES }, billingPeriod: { not: BillingPeriod.NONE } },
      orderBy: { currentPeriodEnd: 'desc' },
    });
    if (!sub) throw new BadRequestException('No tienes una suscripción para renovar');
    if (sub.scheduledPlanOptionId) throw new BadRequestException('Tienes un cambio de plan programado: elige el plan nuevo para pagarlo');
    const live = await this.liveIntent(sub.id);
    if (live) return { message: 'Ya tienes un QR de renovación vigente', subscriptionId: sub.id, payment: this.intentView(live) };
    const option = await this.renewalOption(sub);
    if (!option) throw new BadRequestException('Este plan ya no se ofrece. Elige otro plan.');
    const intent = await this.saveIntent(seller.id, sub.id, await this.requestQr(option.price, `Renovación plan ${option.plan.name}`));
    return { message: 'Renovación pendiente de pago. Escanea el QR.', subscriptionId: sub.id, payment: this.intentView(intent) };
  }

  async updateMine(userId: string, dto: UpdateMySubscriptionDto) {
    const seller = await this.sellerOf(userId);
    const sub = await this.prisma.sellerSubscription.findFirst({
      where: { sellerId: seller.id, status: { in: COMMISSION_SUB_STATUSES } },
      orderBy: { currentPeriodEnd: 'desc' },
    });
    if (!sub) throw new BadRequestException('No tienes una suscripción vigente');
    const updated = await this.prisma.sellerSubscription.update({
      where: { id: sub.id },
      data: {
        autoRenew: dto.autoRenew,
        cancelAtPeriodEnd: dto.cancelAtPeriodEnd,
        // Quitar la cancelación también descarta un cambio de plan programado
        ...(dto.cancelAtPeriodEnd === false ? { scheduledPlanOptionId: null } : {}),
      },
      include: SUB_INCLUDE,
    });
    invalidateStore(this.prisma, seller.id);
    return updated;
  }

  /** Cancela la suscripción pendiente de pago (y su QR). */
  async cancelPending(userId: string) {
    const seller = await this.sellerOf(userId);
    const pending = await this.prisma.sellerSubscription.findFirst({ where: { sellerId: seller.id, status: SubStatus.PENDING_PAYMENT } });
    if (!pending) throw new BadRequestException('No tienes un pago de plan pendiente');
    const live = await this.liveIntent(pending.id);
    if (live) await this.paymentIntents.releaseUnpaid(live.id, 'CANCELLED');
    await this.prisma.sellerSubscription.updateMany({
      where: { id: pending.id, status: SubStatus.PENDING_PAYMENT },
      data: { status: SubStatus.CANCELLED, cancelledAt: new Date() },
    });
    invalidateStore(this.prisma, seller.id);
    return { message: 'Pago de plan cancelado' };
  }

  // ------------------------------------------------------------------ pagos

  /**
   * Aplica un pago confirmado a la suscripción del intent (dentro de la tx):
   * - PENDING_PAYMENT / CANCELLED (pago tardío): se activa desde ahora y reemplaza a la vigente.
   * - ACTIVE / GRACE: renovación, extiende desde el fin del período.
   * - EXPIRED: se reactiva desde ahora.
   */
  private async applyPayment(tx: Tx, intent: { id: string; sellerId: string | null; subscriptionId: string | null; totalAmount: Prisma.Decimal }, payment: SubscriptionPayment) {
    if (!intent.subscriptionId || !intent.sellerId) throw new Error('INTENT_WITHOUT_SUBSCRIPTION');
    const sub = (await tx.sellerSubscription.findUnique({ where: { id: intent.subscriptionId }, include: { plan: true, planOption: true } })) as SubRow | null;
    if (!sub) throw new Error('SUBSCRIPTION_NOT_FOUND');
    const now = new Date();

    let start: Date;
    let optionId = sub.planOptionId;
    let price = sub.priceSnapshot;
    let commission = sub.commissionSnapshot;

    if (sub.status === SubStatus.ACTIVE || sub.status === SubStatus.GRACE) {
      // Renovación: snapshot del precio vigente que se cobró
      start = sub.currentPeriodEnd && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now;
      const opt = await tx.planOption.findFirst({
        where: { planId: sub.planId, billingPeriod: sub.billingPeriod, isActive: true },
        orderBy: { createdAt: 'desc' },
      });
      if (opt && new Prisma.Decimal(opt.price).equals(intent.totalAmount)) {
        optionId = opt.id;
        price = opt.price;
        commission = opt.commissionPercentage;
      }
    } else {
      start = now;
      // Reemplaza la suscripción vigente (subir de plan es inmediato)
      await tx.sellerSubscription.updateMany({
        where: { sellerId: intent.sellerId, id: { not: sub.id }, status: { in: COMMISSION_SUB_STATUSES } },
        data: { status: SubStatus.CANCELLED, cancelledAt: now },
      });
      // Otras pendientes de la tienda ya no aplican
      await tx.sellerSubscription.updateMany({
        where: { sellerId: intent.sellerId, id: { not: sub.id }, status: SubStatus.PENDING_PAYMENT },
        data: { status: SubStatus.CANCELLED, cancelledAt: now },
      });
    }
    const end = periodEnd(start, sub.billingPeriod);

    await tx.sellerSubscription.update({
      where: { id: sub.id },
      data: {
        status: SubStatus.ACTIVE,
        planOptionId: optionId,
        priceSnapshot: price,
        commissionSnapshot: commission,
        currentPeriodStart: sub.status === SubStatus.ACTIVE || sub.status === SubStatus.GRACE ? sub.currentPeriodStart ?? start : start,
        currentPeriodEnd: end,
        graceEndsAt: null,
        cancelledAt: null,
        renewalNotice7dAt: null,
        renewalNotice1dAt: null,
      },
    });
    await tx.sellerProfile.update({ where: { id: intent.sellerId }, data: { planId: sub.planId } });
    await tx.paymentLog.create({
      data: {
        paymentIntentId: intent.id,
        sellerId: intent.sellerId,
        subscriptionPlanId: sub.planId,
        eventType: 'SUBSCRIPTION_PAYMENT',
        amount: intent.totalAmount,
        providerRef: payment.reference,
        idempotencyKey: `subscription-${intent.id}`,
        rawPayload: (payment.raw ?? null) as any,
      },
    });
    return { planName: sub.plan.name, end };
  }

  /** Pago a tiempo (webhook o verificación manual). Idempotente. */
  async handlePaid(intentId: string, payment: SubscriptionPayment): Promise<'PAID' | 'NOT_AWAITING' | 'FAILED'> {
    let sellerUserId: string | null = null;
    let sellerId: string | null = null;
    let summary: { planName: string; end: Date | null } | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const claim = await tx.paymentIntent.updateMany({
          where: { id: intentId, status: IntentStatus.AWAITING_PAYMENT },
          data: { status: IntentStatus.PAID, paidAt: new Date(), providerRef: payment.reference },
        });
        if (claim.count === 0) throw new Error('ALREADY_PROCESSED');
        const intent = await tx.paymentIntent.findUnique({ where: { id: intentId }, include: { seller: { select: { userId: true } } } });
        if (!intent) throw new Error('INTENT_NOT_FOUND');
        sellerUserId = intent.seller?.userId ?? null;
        sellerId = intent.sellerId;
        summary = await this.applyPayment(tx, intent, payment);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (err: any) {
      if (err.message === 'ALREADY_PROCESSED') return 'NOT_AWAITING';
      this.logger.error(`Fallo confirmando el pago de suscripción ${intentId}`, err);
      return 'FAILED';
    }
    const s = summary as { planName: string; end: Date | null } | null;
    await this.refreshCatalog(sellerId);
    await this.notify(sellerUserId, 'Plan activado', `Tu plan "${s?.planName}" está vigente${s?.end ? ` hasta el ${s.end.toISOString().slice(0, 10)}` : ''}.`);
    await emitPaymentConfirmed(this.prisma, this.realtime, intentId);
    return 'PAID';
  }

  /** Pago tardío de un QR de suscripción vencido: se aplica igual (no hay stock que perder). */
  async reviveExpired(intentId: string, payment: SubscriptionPayment): Promise<{ ok: boolean; reason?: string }> {
    let sellerUserId: string | null = null;
    let sellerId: string | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const intent = await tx.paymentIntent.findUnique({ where: { id: intentId }, include: { seller: { select: { userId: true, deletedAt: true } } } });
        if (!intent || intent.status !== IntentStatus.EXPIRED) throw new Error('NOT_EXPIRED');
        if (!intent.seller || intent.seller.deletedAt) throw new Error('UNAVAILABLE');
        const claim = await tx.paymentIntent.updateMany({
          where: { id: intentId, status: IntentStatus.EXPIRED },
          data: { status: IntentStatus.PAID, paidAt: new Date(), providerRef: payment.reference },
        });
        if (claim.count === 0) throw new Error('NOT_EXPIRED');
        sellerUserId = intent.seller.userId;
        sellerId = intent.sellerId;
        await this.applyPayment(tx, intent, payment);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (err: any) {
      if (['NOT_EXPIRED', 'UNAVAILABLE'].includes(err.message)) return { ok: false, reason: err.message };
      this.logger.error(`No se pudo recuperar el pago de suscripción vencido ${intentId}`, err);
      return { ok: false, reason: 'FAILED' };
    }
    await this.refreshCatalog(sellerId);
    await this.notify(sellerUserId, 'Plan activado', 'Tu pago llegó después de vencer el QR, pero tu plan quedó activado.');
    await emitPaymentConfirmed(this.prisma, this.realtime, intentId);
    return { ok: true };
  }

  // ------------------------------------------------------------------- crons

  /** Plan al que cae la tienda: el programado, el de respaldo o el por defecto. */
  private async fallbackPlanId(tx: Tx, planId: string): Promise<string> {
    const plan = await tx.subscriptionPlan.findUnique({ where: { id: planId }, select: { fallbackPlanId: true } });
    if (plan?.fallbackPlanId) return plan.fallbackPlanId;
    const def = await tx.subscriptionPlan.findFirst({ where: { isDefault: true, deletedAt: null }, select: { id: true } });
    return def?.id ?? planId;
  }

  /** Termina una suscripción: EXPIRED y la tienda pasa al plan programado / de respaldo. */
  async expire(subscriptionId: string, now = new Date()) {
    let userId: string | null = null;
    let message = '';
    let sellerId: string | null = null;
    let paused = false;
    await this.prisma.$transaction(async (tx) => {
      const sub = await tx.sellerSubscription.findUnique({
        where: { id: subscriptionId },
        include: { scheduledPlanOption: { include: { plan: true } }, seller: { select: { userId: true } } },
      });
      if (!sub || !COMMISSION_SUB_STATUSES.includes(sub.status)) return;
      const deadline = sub.status === SubStatus.GRACE ? sub.graceEndsAt : sub.currentPeriodEnd;
      if (deadline && deadline > now) return;
      const claim = await tx.sellerSubscription.updateMany({
        where: {
          id: sub.id,
          status: sub.status,
          currentPeriodEnd: sub.currentPeriodEnd,
          graceEndsAt: sub.graceEndsAt,
        },
        data: { status: SubStatus.EXPIRED, graceEndsAt: null },
      });
      if (claim.count === 0) return;
      userId = sub.seller.userId;
      sellerId = sub.sellerId;

      const scheduled = sub.scheduledPlanOption;
      if (scheduled && scheduled.isActive && scheduled.billingPeriod === BillingPeriod.NONE) {
        await tx.sellerProfile.update({ where: { id: sub.sellerId }, data: { planId: scheduled.planId } });
        message = `Tu suscripción terminó y pasaste al plan "${scheduled.plan.name}".`;
        paused = !(await resolveSellerTerms(tx, sub.sellerId)).canSell;
        return;
      }
      const target = await this.fallbackPlanId(tx, sub.planId);
      await tx.sellerProfile.update({ where: { id: sub.sellerId }, data: { planId: target } });
      if (scheduled && scheduled.isActive) {
        // Cambio programado a otro plan pago: queda pendiente de pago
        await tx.sellerSubscription.create({
          data: {
            sellerId: sub.sellerId,
            planId: scheduled.planId,
            planOptionId: scheduled.id,
            billingPeriod: scheduled.billingPeriod,
            priceSnapshot: scheduled.price,
            commissionSnapshot: scheduled.commissionPercentage,
            status: SubStatus.PENDING_PAYMENT,
          },
        });
        message = `Tu suscripción terminó. Paga el plan "${scheduled.plan.name}" desde "Mi plan" para activarlo.`;
      } else {
        message = 'Tu suscripción terminó y tu tienda pasó al plan sin suscripción.';
      }
      paused = !(await resolveSellerTerms(tx, sub.sellerId)).canSell;
    });
    await this.refreshCatalog(sellerId);
    if (paused) message += " Tu tienda está pausada: ya no aparece en Jast y no puedes vender ni hacer lives hasta que pagues tu plan desde 'Mi plan'.";
    if (userId) await this.notify(userId, 'Tu plan venció', message);
  }

  /** Ciclo de vencimientos, gracia y avisos de renovación. */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async runLifecycle(now = new Date()) {
    // 1. Períodos vencidos
    const due = await this.prisma.sellerSubscription.findMany({
      where: { status: SubStatus.ACTIVE, currentPeriodEnd: { lte: now } },
      select: { id: true, sellerId: true, autoRenew: true, cancelAtPeriodEnd: true, scheduledPlanOptionId: true, priceSnapshot: true, note: true, seller: { select: { userId: true } } },
      take: 500,
    });
    for (const sub of due) {
      try {
        // La prueba gratis (0 Bs) también tiene días de gracia para pagar la primera mensualidad (19-11)
        const isTrial = sub.note === TRIAL_NOTE;
        const renews = sub.autoRenew && !sub.cancelAtPeriodEnd && !sub.scheduledPlanOptionId && (isTrial || new Prisma.Decimal(sub.priceSnapshot).gt(0));
        if (!renews) {
          await this.expire(sub.id, now);
          continue;
        }
        const graceEndsAt = new Date(now.getTime() + SUBSCRIPTION_GRACE_DAYS * DAY_MS);
        const moved = await this.prisma.sellerSubscription.updateMany({
          where: { id: sub.id, status: SubStatus.ACTIVE, currentPeriodEnd: { lte: now } },
          data: { status: SubStatus.GRACE, graceEndsAt },
        });
        if (moved.count) {
          invalidateStore(this.prisma, sub.sellerId);
          await this.notify(
            sub.seller.userId,
            'Renueva tu plan',
            isTrial
              ? `${LAUNCH_TRIAL_MONTHS === 1 ? 'Terminó tu mes gratis' : 'Terminó tu prueba gratis'}. Tienes ${SUBSCRIPTION_GRACE_DAYS} días para pagar la mensualidad desde "Mi plan"; si no, tu tienda deja de vender hasta que la pagues.`
              : `Tu plan venció. Tienes ${SUBSCRIPTION_GRACE_DAYS} días para renovarlo; si no, tu tienda deja de vender hasta que lo pagues.`,
          );
        }
      } catch (err) {
        this.logger.error(`Error procesando el vencimiento de la suscripción ${sub.id}`, err as any);
      }
    }

    // 2. Gracia terminada
    const graceOver = await this.prisma.sellerSubscription.findMany({
      where: { status: SubStatus.GRACE, graceEndsAt: { lte: now } },
      select: { id: true },
      take: 500,
    });
    for (const sub of graceOver) {
      try {
        await this.expire(sub.id, now);
      } catch (err) {
        this.logger.error(`Error venciendo la suscripción ${sub.id}`, err as any);
      }
    }

    // 3. Avisos de renovación (7 días y 1 día antes)
    for (const [days, field] of [[7, 'renewalNotice7dAt'], [1, 'renewalNotice1dAt']] as const) {
      const soon = await this.prisma.sellerSubscription.findMany({
        where: {
          status: SubStatus.ACTIVE,
          autoRenew: true,
          cancelAtPeriodEnd: false,
          currentPeriodEnd: { gt: now, lte: new Date(now.getTime() + days * DAY_MS) },
          [field]: null,
        },
        select: { id: true, currentPeriodEnd: true, seller: { select: { userId: true } }, plan: { select: { name: true } } },
        take: 500,
      });
      for (const sub of soon) {
        const claimed = await this.prisma.sellerSubscription.updateMany({ where: { id: sub.id, [field]: null }, data: { [field]: now } });
        if (!claimed.count) continue;
        await this.notify(
          sub.seller.userId,
          days === 1 ? 'Tu plan vence mañana' : 'Tu plan vence pronto',
          `Tu plan "${sub.plan.name}" vence el ${sub.currentPeriodEnd!.toISOString().slice(0, 10)}. Renuévalo desde "Mi plan".`,
        );
      }
    }
  }

  // ------------------------------------------------------------------- admin

  /**
   * Prueba gratis del lanzamiento para TODAS las tiendas que no tienen una
   * suscripción vigente ni una prueba anterior (POST /admin/plans/launch-trial).
   * `restart: true` además vuelve a empezar desde hoy las pruebas que siguen
   * sin pagar (para correrlo el día del lanzamiento después de la beta).
   */
  async grantLaunchTrialToAll(restart = false, now = new Date()) {
    const sellers = await this.prisma.sellerProfile.findMany({ where: { deletedAt: null }, select: { id: true } });
    let granted = 0;
    for (const s of sellers) {
      if (await grantLaunchTrial(this.prisma, s.id, now).catch(() => null)) {
        granted++;
        await this.refreshCatalog(s.id);
      }
    }
    let restarted = 0;
    if (restart) {
      const trials = await this.prisma.sellerSubscription.findMany({
        where: { note: TRIAL_NOTE, status: { in: [SubStatus.ACTIVE, SubStatus.GRACE] } },
        select: { id: true, sellerId: true },
      });
      for (const t of trials) {
        await this.prisma.sellerSubscription.update({
          where: { id: t.id },
          data: { status: SubStatus.ACTIVE, graceEndsAt: null, currentPeriodStart: now, currentPeriodEnd: addMonths(now, LAUNCH_TRIAL_MONTHS), renewalNotice7dAt: null, renewalNotice1dAt: null },
        });
        invalidateStore(this.prisma, t.sellerId);
        restarted++;
      }
    }
    return { message: `Prueba gratis: ${granted} tienda(s) nuevas${restart ? `, ${restarted} reiniciada(s) desde hoy` : ''}`, granted, restarted, months: LAUNCH_TRIAL_MONTHS };
  }

  /** Prueba gratis de una tienda nueva (la llama UsersService al crear el perfil de vendedor). */
  async trialForNewSeller(sellerId: string, now = new Date()) {
    if (!trialOpen(now)) return null;
    const trial = await grantLaunchTrial(this.prisma, sellerId, now).catch((err) => {
      this.logger.error(`No se pudo dar la prueba gratis a la tienda ${sellerId}: ${(err as Error)?.message ?? err}`);
      return null;
    });
    if (trial) await this.refreshCatalog(sellerId);
    return trial;
  }

  async list(q: ListSubscriptionsQueryDto) {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const where: Prisma.SellerSubscriptionWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.sellerId ? { sellerId: q.sellerId } : {}),
      ...(q.expiringBefore ? { currentPeriodEnd: { lte: new Date(q.expiringBefore) } } : {}),
    };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.sellerSubscription.count({ where }),
      this.prisma.sellerSubscription.findMany({
        where,
        orderBy: [{ currentPeriodEnd: 'asc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: { ...SUB_INCLUDE, seller: { select: { id: true, storeName: true } } },
      }),
    ]);
    return { items, total, page, limit };
  }

  /**
   * Asignación manual del admin. charge=true genera el QR para la tienda;
   * charge=false la activa sin cobro con las fechas indicadas (acuerdos especiales).
   */
  async assign(adminId: string, sellerId: string, dto: AssignPlanDto) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { id: sellerId } });
    if (!seller || seller.deletedAt) throw new NotFoundException('Tienda no encontrada');
    const option = await this.prisma.planOption.findUnique({ where: { id: dto.planOptionId }, include: { plan: true } });
    if (!option || !option.isActive || option.plan.deletedAt) throw new NotFoundException('Opción de plan no disponible');

    if (option.billingPeriod === BillingPeriod.NONE) {
      const now = new Date();
      await this.prisma.$transaction([
        this.prisma.sellerSubscription.updateMany({
          where: { sellerId, status: { in: [...COMMISSION_SUB_STATUSES, SubStatus.PENDING_PAYMENT] } },
          data: { status: SubStatus.CANCELLED, cancelledAt: now },
        }),
        this.prisma.sellerProfile.update({ where: { id: sellerId }, data: { planId: option.planId } }),
      ]);
      await this.refreshCatalog(sellerId);
      return { message: `La tienda pasó al plan "${option.plan.name}"`, payment: null };
    }

    if (dto.charge) return this.createPending(sellerId, option, adminId, dto.note ?? null);

    const start = dto.periodStart ? new Date(dto.periodStart) : new Date();
    const end = dto.periodEnd ? new Date(dto.periodEnd) : periodEnd(start, option.billingPeriod);
    if (end && end <= start) throw new BadRequestException('La fecha de fin debe ser posterior al inicio');
    const now = new Date();
    const sub = await this.prisma.$transaction(async (tx) => {
      await tx.sellerSubscription.updateMany({
        where: { sellerId, status: { in: [...COMMISSION_SUB_STATUSES, SubStatus.PENDING_PAYMENT] } },
        data: { status: SubStatus.CANCELLED, cancelledAt: now },
      });
      await tx.sellerProfile.update({ where: { id: sellerId }, data: { planId: option.planId } });
      return tx.sellerSubscription.create({
        data: {
          sellerId,
          planId: option.planId,
          planOptionId: option.id,
          billingPeriod: option.billingPeriod,
          priceSnapshot: option.price,
          commissionSnapshot: option.commissionPercentage,
          status: SubStatus.ACTIVE,
          currentPeriodStart: start,
          currentPeriodEnd: end,
          assignedById: adminId,
          note: dto.note ?? null,
          // Asignada sin cobro: no se renueva sola
          autoRenew: false,
        },
        include: SUB_INCLUDE,
      });
    });
    await this.refreshCatalog(sellerId);
    await this.notify(seller.userId, 'Plan asignado', `Se te asignó el plan "${option.plan.name}"${end ? ` hasta el ${end.toISOString().slice(0, 10)}` : ''}.`);
    return { message: 'Plan asignado sin cobro', subscription: sub, payment: null };
  }
}
