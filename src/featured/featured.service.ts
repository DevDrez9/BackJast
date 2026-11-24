import { resolveSellerTerms } from '../plans/commission.util';
import { assertStoreActive, sellingStoresWhere } from '../plans/store-availability';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  BolivianDepartment,
  FeaturedTarget,
  IntentStatus,
  PaymentPurpose,
  PlacementStatus,
  Prisma,
  ProductStatus,
} from '@prisma/client';
import { randomUUID, createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentIntentsService, money } from '../payments/payment-intents.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { emitPaymentConfirmed } from '../common/realtime/realtime-events';
import { CancelPlacementDto, CreatePlacementDto, ListPlacementsQueryDto, UpsertFeaturedRateDto } from './dto/featured.dto';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Estados que ocupan un cupo (el QR pendiente reserva el cupo hasta vencer). */
const SLOT_STATUSES: PlacementStatus[] = ['AWAITING_PAYMENT', 'SCHEDULED', 'ACTIVE'];

export interface WebhookLike {
  bankReference?: string;
  transactionId: string;
  amount: number;
}

/**
 * Destacados pagados: la tienda paga por QR N días de destacado para la tienda
 * o un producto, según la tarifa diaria del admin. El pago va directo a la
 * plataforma (no pasa por escrow) y, vigente, aparece primero en la portada.
 */
@Injectable()
export class FeaturedService {
  private readonly logger = new Logger(FeaturedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentIntents: PaymentIntentsService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  /** Include común de un destacado: producto, tienda, tarifa (departamento) y pago. */
  private static readonly PLACEMENT_INCLUDE = {
    product: { select: { id: true, title: true, imageUrls: true } },
    seller: { select: { id: true, storeName: true, logoUrl: true } },
    rate: { select: { department: true } },
    paymentIntent: { select: { id: true, status: true, qrCodeUrl: true, qrExpiresAt: true, refundedAmount: true, paidAt: true } },
  } satisfies Prisma.FeaturedPlacementInclude;

  /** Aplana el destacado: `department` (de la tarifa) y `refundedAmount` (del pago). */
  private shapePlacement(
    p: Prisma.FeaturedPlacementGetPayload<{ include: typeof FeaturedService.PLACEMENT_INCLUDE }>,
    opts: { withQr?: boolean } = {},
  ) {
    const { rate, paymentIntent, ...rest } = p;
    let shapedIntent: Omit<NonNullable<typeof paymentIntent>, 'qrCodeUrl'> | NonNullable<typeof paymentIntent> | null = null;
    if (paymentIntent) {
      const { qrCodeUrl, ...pi } = paymentIntent;
      shapedIntent = opts.withQr && p.status === 'AWAITING_PAYMENT' ? { ...pi, qrCodeUrl } : pi;
    }
    return {
      ...rest,
      department: rate?.department ?? null,
      refundedAmount: paymentIntent?.refundedAmount ?? null,
      // true = destacado de premio (beneficio del plan), sin pago
      isReward: !!p.creditId,
      paymentIntent: shapedIntent,
    };
  }

  private async notify(userId: string, title: string, message: string) {
    try {
      await this.notifications.createNotification(userId, title, message, 'PAYMENT', '/featured');
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}`, err as any);
    }
  }

  // ------------------------------------------------------------------ tarifas

  listRates(onlyActive = true) {
    return this.prisma.featuredRate.findMany({
      where: onlyActive ? { isActive: true } : {},
      orderBy: [{ target: 'asc' }, { department: 'asc' }],
    });
  }

  async upsertRate(dto: UpsertFeaturedRateDto) {
    const department = dto.department ?? null;
    // @@unique con department null no evita duplicados en Postgres: se busca a mano.
    const existing = await this.prisma.featuredRate.findFirst({ where: { target: dto.target, department } });
    const minDays = dto.minDays ?? existing?.minDays ?? 1;
    const maxDays = dto.maxDays ?? existing?.maxDays ?? 30;
    if (minDays > maxDays) throw new BadRequestException('minDays no puede ser mayor que maxDays');
    const data = {
      target: dto.target,
      department,
      pricePerDay: dto.pricePerDay,
      maxSlots: dto.maxSlots ?? null,
      minDays,
      maxDays,
      isActive: dto.isActive ?? true,
    };
    return existing
      ? this.prisma.featuredRate.update({ where: { id: existing.id }, data })
      : this.prisma.featuredRate.create({ data });
  }

  async deleteRate(id: string) {
    const inUse = await this.prisma.featuredPlacement.count({ where: { rateId: id } });
    if (inUse > 0) {
      await this.prisma.featuredRate.update({ where: { id }, data: { isActive: false } });
      return { message: 'La tarifa tiene compras asociadas: se desactivó en lugar de borrarse' };
    }
    await this.prisma.featuredRate.delete({ where: { id } }).catch(() => {
      throw new NotFoundException('Tarifa no encontrada');
    });
    return { message: 'Tarifa eliminada' };
  }

  /** Tarifa aplicable: la del departamento de la tienda o, si no hay, la nacional. */
  async resolveRate(target: FeaturedTarget, department: BolivianDepartment | null | undefined) {
    const rates = await this.prisma.featuredRate.findMany({
      where: { target, isActive: true, OR: [{ department: department ?? undefined }, { department: null }] },
    });
    const rate = rates.find((r) => department && r.department === department) ?? rates.find((r) => !r.department);
    if (!rate) throw new BadRequestException('No hay una tarifa de destacado disponible');
    return rate;
  }

  async countOverlapping(
    db: Pick<PrismaService, 'featuredPlacement'>,
    rateId: string,
    startsAt: Date,
    endsAt: Date,
  ) {
    return db.featuredPlacement.count({
      where: {
        rateId,
        status: { in: SLOT_STATUSES },
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        // Un QR pendiente solo reserva el cupo mientras no venza
        OR: [{ status: { not: 'AWAITING_PAYMENT' } }, { paymentIntent: { qrExpiresAt: { gt: new Date() } } }],
      },
    });
  }

  async availability(target: FeaturedTarget, department: BolivianDepartment | undefined, from: string | undefined, days: number) {
    const rate = await this.resolveRate(target, department);
    const startsAt = from ? new Date(from) : new Date();
    const endsAt = new Date(startsAt.getTime() + days * DAY_MS);
    const used = rate.maxSlots ? await this.countOverlapping(this.prisma, rate.id, startsAt, endsAt) : 0;
    return {
      rateId: rate.id,
      pricePerDay: rate.pricePerDay,
      amount: money(new Prisma.Decimal(rate.pricePerDay).mul(days)),
      minDays: rate.minDays,
      maxDays: rate.maxDays,
      maxSlots: rate.maxSlots,
      slotsLeft: rate.maxSlots ? Math.max(rate.maxSlots - used, 0) : null,
      available: !rate.maxSlots || used < rate.maxSlots,
      startsAt,
      endsAt,
    };
  }

  // ------------------------------------------------------------------- compra

  async createPlacement(userId: string, dto: CreatePlacementDto) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!seller || seller.deletedAt) throw new ForbiddenException('Solo el dueño de la tienda puede comprar destacados');

    await assertStoreActive(this.prisma, seller.id);
    let productId: string | null = null;
    if (dto.target === FeaturedTarget.PRODUCT) {
      const product = await this.prisma.product.findUnique({ where: { id: dto.productId! } });
      if (!product || product.deletedAt || product.sellerId !== seller.id) throw new NotFoundException('Producto no encontrado');
      if (product.status !== ProductStatus.ACTIVE) throw new BadRequestException('Solo se pueden destacar productos activos');
      productId = product.id;
    }

    const rate = await this.resolveRate(dto.target, seller.department);
    if (dto.days < rate.minDays || dto.days > rate.maxDays) {
      throw new BadRequestException(`La duración debe estar entre ${rate.minDays} y ${rate.maxDays} días`);
    }

    const now = new Date();
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : now;
    if (startsAt.getTime() < now.getTime() - 5 * 60 * 1000) throw new BadRequestException('La fecha de inicio no puede estar en el pasado');
    if (startsAt.getTime() > now.getTime() + 60 * DAY_MS) throw new BadRequestException('Solo se puede reservar hasta 60 días por adelantado');
    const endsAt = new Date(startsAt.getTime() + dto.days * DAY_MS);
    const amount = money(new Prisma.Decimal(rate.pricePerDay).mul(dto.days));

    if (rate.maxSlots && (await this.countOverlapping(this.prisma, rate.id, startsAt, endsAt)) >= rate.maxSlots) {
      throw new BadRequestException('No hay cupos de destacado disponibles en esas fechas');
    }

    const intentId = randomUUID();
    const qr = await this.paymentIntents.generateQr(
      intentId,
      amount,
      `Destacado de ${dto.target === 'STORE' ? 'tienda' : 'producto'} por ${dto.days} día(s)`,
      'featured',
    );

    const { placement, intent } = await this.prisma.$transaction(async (tx) => {
      // Re-chequeo del cupo dentro de la transacción serializable
      if (rate.maxSlots && (await this.countOverlapping(tx, rate.id, startsAt, endsAt)) >= rate.maxSlots) {
        throw new BadRequestException('No hay cupos de destacado disponibles en esas fechas');
      }
      const intent = await tx.paymentIntent.create({
        data: {
          id: intentId,
          purpose: PaymentPurpose.FEATURED,
          sellerId: seller.id,
          itemsAmount: amount,
          totalAmount: amount,
          qrCodeUrl: qr.qrCodeUrl,
          qrExpiresAt: qr.qrExpiresAt,
        },
      });
      const placement = await tx.featuredPlacement.create({
        include: FeaturedService.PLACEMENT_INCLUDE,
        data: {
          sellerId: seller.id,
          target: dto.target,
          productId,
          rateId: rate.id,
          paymentIntentId: intentId,
          pricePerDay: rate.pricePerDay,
          days: dto.days,
          amount,
          startsAt,
          endsAt,
        },
      });
      return { placement, intent };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    await this.paymentIntents.scheduleRelease?.(intentId, qr.qrExpiresAt);
    const { providerRef, ...paymentIntent } = intent ?? ({} as NonNullable<typeof intent>);
    return {
      placement: placement ? this.shapePlacement(placement) : placement,
      paymentIntent,
      qrData: qr.raw,
      paymentIntentId: intentId,
      qrExpiresAt: qr.qrExpiresAt,
    };
  }

  /**
   * Pago confirmado (lo llama el webhook de órdenes cuando el intent es
   * FEATURED). Idempotente: el reclamo del intent solo se hace una vez.
   * Si el destacado empieza después de lo programado por un pago tardío
   * dentro del QR, se corre la ventana para no perder días pagados.
   */
  async handlePaid(intentId: string, webhook: WebhookLike): Promise<'PAID' | 'NOT_AWAITING' | 'FAILED'> {
    let sellerUserId: string | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const claim = await tx.paymentIntent.updateMany({
          where: { id: intentId, status: IntentStatus.AWAITING_PAYMENT },
          data: { status: IntentStatus.PAID, paidAt: new Date(), providerRef: webhook.bankReference || webhook.transactionId },
        });
        if (claim.count === 0) throw new Error('ALREADY_PROCESSED');

        const placement = await tx.featuredPlacement.findUnique({
          where: { paymentIntentId: intentId },
          include: { seller: { select: { userId: true } } },
        });
        if (!placement) throw new Error('PLACEMENT_NOT_FOUND');
        sellerUserId = placement.seller.userId;

        const now = new Date();
        let { startsAt, endsAt } = placement;
        if (startsAt < now) {
          startsAt = now;
          endsAt = new Date(now.getTime() + placement.days * DAY_MS);
        }
        const { canSell } = await resolveSellerTerms(tx, placement.sellerId);
        await tx.featuredPlacement.update({
          where: { id: placement.id },
          data: { status: canSell && startsAt <= now ? PlacementStatus.ACTIVE : PlacementStatus.SCHEDULED, startsAt, endsAt },
        });
        await tx.paymentLog.create({
          data: {
            paymentIntentId: intentId,
            sellerId: placement.sellerId,
            eventType: 'FEATURED_PAYMENT',
            amount: placement.amount,
            providerRef: webhook.bankReference || webhook.transactionId,
            idempotencyKey: webhook.bankReference ? `featured-${webhook.bankReference}` : `featured-${intentId}`,
            rawPayload: webhook as any,
          },
        });
      });
    } catch (err: any) {
      if (err.message === 'ALREADY_PROCESSED') {
        this.logger.warn(`El destacado ${intentId} ya no estaba esperando pago (duplicado, concurrente o vencido)`);
        return 'NOT_AWAITING';
      }
      this.logger.error(`Fallo confirmando el pago del destacado ${intentId}`, err);
      return 'FAILED';
    }
    if (sellerUserId) await this.notify(sellerUserId, 'Destacado confirmado', 'Tu pago fue confirmado. Tu destacado ya está programado.');
    await emitPaymentConfirmed(this.prisma, this.realtime, intentId);
    return 'PAID';
  }

  /**
   * Pago tardío de un QR de destacado vencido: se reactiva el destacado (con
   * la ventana corrida si ya empezó) siempre que el producto siga activo y
   * haya cupo. Si no, devuelve `ok: false` y el pago se reembolsa.
   */
  async reviveExpired(intentId: string, webhook: WebhookLike): Promise<{ ok: boolean; reason?: string }> {
    let sellerUserId: string | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const placement = await tx.featuredPlacement.findUnique({
          where: { paymentIntentId: intentId },
          include: { seller: { select: { userId: true, deletedAt: true } }, rate: true, product: { select: { status: true, deletedAt: true } } },
        });
        if (!placement || placement.status !== PlacementStatus.CANCELLED) throw new Error('NOT_EXPIRED');
        if (placement.seller.deletedAt) throw new Error('UNAVAILABLE');
        if (placement.productId && (!placement.product || placement.product.deletedAt || placement.product.status !== ProductStatus.ACTIVE)) {
          throw new Error('UNAVAILABLE');
        }

        const now = new Date();
        let { startsAt, endsAt } = placement;
        if (startsAt < now) {
          startsAt = now;
          endsAt = new Date(now.getTime() + placement.days * DAY_MS);
        }
        if (placement.rate.maxSlots && (await this.countOverlapping(tx, placement.rateId, startsAt, endsAt)) >= placement.rate.maxSlots) {
          throw new Error('NO_SLOTS');
        }

        const claim = await tx.paymentIntent.updateMany({
          where: { id: intentId, status: IntentStatus.EXPIRED },
          data: { status: IntentStatus.PAID, paidAt: now, providerRef: webhook.bankReference || webhook.transactionId },
        });
        if (claim.count === 0) throw new Error('NOT_EXPIRED');

        const { canSell } = await resolveSellerTerms(tx, placement.sellerId);
        await tx.featuredPlacement.update({
          where: { id: placement.id },
          data: { status: canSell && startsAt <= now ? PlacementStatus.ACTIVE : PlacementStatus.SCHEDULED, startsAt, endsAt },
        });
        await tx.paymentLog.create({
          data: {
            paymentIntentId: intentId,
            sellerId: placement.sellerId,
            eventType: 'FEATURED_PAYMENT',
            amount: placement.amount,
            providerRef: webhook.bankReference || webhook.transactionId,
            idempotencyKey: webhook.bankReference ? `featured-${webhook.bankReference}` : `featured-${intentId}`,
          },
        });
        sellerUserId = placement.seller.userId;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (err: any) {
      if (['NOT_EXPIRED', 'UNAVAILABLE', 'NO_SLOTS'].includes(err.message)) return { ok: false, reason: err.message };
      this.logger.error(`No se pudo recuperar el destacado vencido ${intentId}`, err);
      return { ok: false, reason: 'FAILED' };
    }
    if (sellerUserId) {
      await this.notify(sellerUserId, 'Destacado confirmado', 'Tu pago llegó después de que venciera el QR, pero tu destacado se activó igual.');
    }
    await emitPaymentConfirmed(this.prisma, this.realtime, intentId);
    return { ok: true };
  }

  async myPlacements(userId: string) {
    const rows = await this.prisma.featuredPlacement.findMany({
      where: { seller: { userId } },
      orderBy: { createdAt: 'desc' },
      include: FeaturedService.PLACEMENT_INCLUDE,
    });
    return rows.map((p) => this.shapePlacement(p, { withQr: true }));
  }

  // ------------------------------------------------------------------- admin

  async listPlacements(query: ListPlacementsQueryDto) {
    const rows = await this.prisma.featuredPlacement.findMany({
      where: { ...(query.status ? { status: query.status } : {}), ...(query.target ? { target: query.target } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: FeaturedService.PLACEMENT_INCLUDE,
    });
    return rows.map((p) => this.shapePlacement(p));
  }

  /** Destacado ya actualizado (para la respuesta de cancelar); {} si no se pudo releer. */
  private async loadPlacement(id: string) {
    const p = await this.prisma.featuredPlacement
      .findUnique({ where: { id }, include: FeaturedService.PLACEMENT_INCLUDE })
      .catch(() => null);
    return p ? this.shapePlacement(p) : {};
  }

  /** Cancela un destacado. Si estaba pagado y `refund`, devuelve los días no usados. */
  async cancel(placementId: string, dto: CancelPlacementDto) {
    const placement = await this.prisma.featuredPlacement.findUnique({ where: { id: placementId } });
    if (!placement) throw new NotFoundException('Destacado no encontrado');
    if (placement.status === 'CANCELLED' || placement.status === 'EXPIRED') {
      throw new BadRequestException('El destacado ya terminó o fue cancelado');
    }

    if (placement.status === 'AWAITING_PAYMENT' && placement.paymentIntentId) {
      await this.paymentIntents.releaseUnpaid(placement.paymentIntentId, 'CANCELLED');
      return { ...(await this.loadPlacement(placementId)), message: 'Destacado cancelado (no estaba pagado)', refunded: '0' };
    }

    const previousStatus = placement.status;
    const res = await this.prisma.featuredPlacement.updateMany({
      where: { id: placementId, status: { in: ['SCHEDULED', 'ACTIVE'] } },
      data: { status: 'CANCELLED' },
    });
    if (res.count === 0) throw new BadRequestException('El destacado cambió de estado concurrentemente');

    let refunded = new Prisma.Decimal(0);
    // Destacado de premio: no hay nada que devolver. Si todavía no empezó, el premio vuelve a estar disponible.
    if (!placement.paymentIntentId) {
      if (placement.creditId && previousStatus === 'SCHEDULED') {
        await this.prisma.featuredCredit.updateMany({ where: { id: placement.creditId, status: 'USED' }, data: { status: 'AVAILABLE', usedAt: null } });
        await this.prisma.featuredPlacement.update({ where: { id: placementId }, data: { creditId: null } });
      }
      return { ...(await this.loadPlacement(placementId)), message: 'Destacado de premio cancelado', refunded };
    }
    if (dto.refund ?? true) {
      const now = Date.now();
      const usedMs = Math.max(0, Math.min(now, placement.endsAt.getTime()) - placement.startsAt.getTime());
      const unusedDays = Math.max(0, placement.days - Math.ceil(usedMs / DAY_MS));
      refunded = money(new Prisma.Decimal(placement.pricePerDay).mul(unusedDays));
      if (refunded.gt(0)) {
        try {
          await this.paymentIntents.refund(
            placement.paymentIntentId!,
            refunded,
            `Reembolso de ${unusedDays} día(s) de destacado no usados`,
            `featured-refund-${placement.id}`,
          );
        } catch (error) {
          // Sin reembolso no se cancela: el destacado vuelve a su estado para
          // poder reintentar (antes quedaba CANCELLED y sin forma de devolver).
          await this.prisma.featuredPlacement.updateMany({
            where: { id: placementId, status: 'CANCELLED' },
            data: { status: previousStatus },
          });
          throw error;
        }
      }
    }
    return { ...(await this.loadPlacement(placementId)), message: 'Destacado cancelado', refunded };
  }

  async revenue(from: string, to: string) {
    const start = new Date(from);
    const end = new Date(to);
    end.setHours(23, 59, 59, 999);
    const logs = await this.prisma.paymentLog.findMany({
      where: { eventType: 'FEATURED_PAYMENT', createdAt: { gte: start, lte: end } },
      select: { amount: true, createdAt: true },
    });
    // Agrupado por día en hora de Bolivia
    const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' });
    const byDay = new Map<string, { amount: Prisma.Decimal; count: number }>();
    let total = new Prisma.Decimal(0);
    for (const l of logs) {
      const day = dayOf.format(l.createdAt);
      const d = byDay.get(day) ?? { amount: new Prisma.Decimal(0), count: 0 };
      d.amount = d.amount.add(l.amount);
      d.count += 1;
      byDay.set(day, d);
      total = total.add(l.amount);
    }
    return {
      from: start,
      to: end,
      total: money(total),
      count: logs.length,
      days: [...byDay.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, d]) => ({ date, amount: money(d.amount), count: d.count })),
    };
  }

  // -------------------------------------------------------------- portada/cron

  /**
   * Destacados pagados vigentes para la portada. Si hay más que `limit`, se
   * rotan con un orden pseudoaleatorio que cambia cada día (justo para todos).
   */
  async getActiveSponsored(target: FeaturedTarget, department: BolivianDepartment | undefined, limit: number) {
    const now = new Date();
    const placements = await this.prisma.featuredPlacement.findMany({
      where: {
        target,
        status: PlacementStatus.ACTIVE,
        startsAt: { lte: now },
        endsAt: { gt: now },
        seller: { deletedAt: null, ...await sellingStoresWhere(this.prisma) },
        ...(department ? { rate: { OR: [{ department }, { department: null }] } } : {}),
      },
      select: { id: true, sellerId: true, productId: true, endsAt: true },
    });
    const day = now.toISOString().slice(0, 10);
    const score = (id: string) => createHash('sha1').update(`${id}:${day}`).digest('hex');
    return placements.sort((a, b) => score(a.id).localeCompare(score(b.id))).slice(0, limit);
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  async rotateStatuses() {
    const now = new Date();
    const activated = await this.prisma.featuredPlacement.updateMany({
      where: { status: PlacementStatus.SCHEDULED, startsAt: { lte: now }, endsAt: { gt: now }, seller: { ...await sellingStoresWhere(this.prisma) } },
      data: { status: PlacementStatus.ACTIVE },
    });
    const expired = await this.prisma.featuredPlacement.updateMany({
      where: { status: { in: [PlacementStatus.ACTIVE, PlacementStatus.SCHEDULED] }, endsAt: { lte: now } },
      data: { status: PlacementStatus.EXPIRED },
    });
    if (activated.count || expired.count) {
      this.logger.log(`Destacados: ${activated.count} activados, ${expired.count} vencidos`);
    }

    // Aviso 24 h antes del vencimiento (una sola vez)
    const soon = await this.prisma.featuredPlacement.findMany({
      where: { status: PlacementStatus.ACTIVE, expiryNotifiedAt: null, endsAt: { lte: new Date(now.getTime() + DAY_MS) } },
      include: { seller: { select: { userId: true } } },
    });
    for (const p of soon) {
      const claim = await this.prisma.featuredPlacement.updateMany({
        where: { id: p.id, expiryNotifiedAt: null },
        data: { expiryNotifiedAt: now },
      });
      if (claim.count) await this.notify(p.seller.userId, 'Tu destacado vence pronto', 'Tu destacado termina en menos de 24 horas. Puedes renovarlo.');
    }
  }
}
