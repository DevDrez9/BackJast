import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { GiftPayoutStatus, Prisma } from '@prisma/client';
import { CronTime } from 'cron';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RedisService } from '../common/redis/redis.service';
import { PAID_STATUSES } from '../orders/checkout.service';
import { decrypt } from '../utils/encryption.util';
import { giftPayoutKey, parseGiftPayoutKey } from './gift-split.util';
import { GiftPayoutsQueryDto } from './dto/lives.dto';

/** Horas que un regalo espera antes de entrar a un pago (margen para revisar fraude con QR). */
export const GIFT_PAYOUT_HOLD_HOURS = Number(process.env.GIFT_PAYOUT_HOLD_HOURS) || 72;
/** Monto mínimo para pagar; lo menor se acumula a la semana siguiente. */
export const GIFT_PAYOUT_MIN_BS = Number(process.env.GIFT_PAYOUT_MIN_BS) || 20;
const GIFT_PAYOUT_HOLD_MS = GIFT_PAYOUT_HOLD_HOURS * 60 * 60_000;
const GIFT_PAYOUT_CRON = '0 9 * * 1';
const GIFT_PAYOUT_ZONE = 'America/La_Paz';
const giftPayoutSchedule = new CronTime(GIFT_PAYOUT_CRON, GIFT_PAYOUT_ZONE);

/**
 * Pago semanal a las tiendas de lo que ganaron en regalos (lunes 09:00 Bolivia).
 * Agrupa los regalos sin pagar de más de GIFT_PAYOUT_HOLD_HOURS en un
 * LiveGiftPayout y lo manda por la misma pasarela de payouts que las ventas,
 * con la clave `giftpayout-<id>` (el webhook PAYOUT_ACCEPTED / PAYOUT_REJECTED
 * lo resuelve en OrdersService.handleWebhook → handleWebhook de aquí).
 */
@Injectable()
export class GiftPayoutsService {
  private readonly logger = new Logger(GiftPayoutsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  private async notify(userId: string | null | undefined, title: string, message: string) {
    if (!userId) return;
    try {
      await this.notifications?.createNotification(userId, title, message, 'PAYMENT', '/stores/me/lives/earnings');
    } catch (err) {
      this.logger.warn(`Aviso de pago de regalos: ${(err as Error)?.message ?? err}`);
    }
  }

  @Cron(GIFT_PAYOUT_CRON, { timeZone: GIFT_PAYOUT_ZONE })
  async weeklyJob() {
    if (process.env.NODE_ENV === 'test') return;
    const token = await this.redis?.lock('lives:gift-payouts', 10 * 60_000).catch(() => null);
    if (this.redis && !token) return;
    try {
      const r = await this.run();
      if (r.payouts) this.logger.log(`Pagos de regalos: ${r.payouts} tienda(s), ${r.amount} Bs`);
    } catch (err) {
      this.logger.error(`Pagos de regalos: ${(err as Error)?.message ?? err}`);
    } finally {
      if (token) await this.redis?.unlock('lives:gift-payouts', token).catch(() => undefined);
    }
  }

  /** Arma y envía los pagos pendientes. Devuelve cuántos y el total. */
  async run(now = new Date()) {
    const cutoff = new Date(now.getTime() - GIFT_PAYOUT_HOLD_MS);
    const due = await this.prisma.liveGift.groupBy({
      by: ['sellerId'],
      where: { payoutId: null, createdAt: { lte: cutoff } },
      _sum: { sellerAmount: true },
    });
    let payouts = 0;
    let amount = new Prisma.Decimal(0);
    for (const d of due) {
      if (new Prisma.Decimal(d._sum.sellerAmount ?? 0).lt(GIFT_PAYOUT_MIN_BS)) continue;
      const payout = await this.prisma.$transaction(async (tx) => {
        const p = await tx.liveGiftPayout.create({ data: { sellerId: d.sellerId, amount: 0 } });
        // Se asignan primero y se suma lo asignado (un regalo nuevo no entra a medias)
        await tx.liveGift.updateMany({ where: { sellerId: d.sellerId, payoutId: null, createdAt: { lte: cutoff } }, data: { payoutId: p.id } });
        const sum = await tx.liveGift.aggregate({ where: { payoutId: p.id }, _sum: { sellerAmount: true } });
        return tx.liveGiftPayout.update({ where: { id: p.id }, data: { amount: sum._sum.sellerAmount ?? 0 } });
      });
      payouts++;
      amount = amount.add(payout.amount);
      await this.send(payout.id);
    }
    return { payouts, amount: amount.toFixed(2) };
  }

  /** Envía (o reenvía con la misma clave) un pago PENDING / FAILED. */
  async send(payoutId: string) {
    const payout = await this.prisma.liveGiftPayout.findUnique({ where: { id: payoutId }, include: { seller: true } });
    if (!payout) throw new NotFoundException('Pago de regalos no encontrado');
    if (payout.status !== GiftPayoutStatus.PENDING && payout.status !== GiftPayoutStatus.FAILED) return payout.status;
    const seller = payout.seller;
    if (!seller.accountNumber) {
      await this.prisma.liveGiftPayout.update({ where: { id: payout.id }, data: { status: GiftPayoutStatus.FAILED, failureReason: 'NO_BANK_ACCOUNT: la tienda no tiene cuenta bancaria' } });
      await this.notify(seller.userId, 'Carga tu cuenta bancaria', `Tienes ${payout.amount} Bs de regalos de tus lives esperando. Carga tu cuenta bancaria para recibirlos.`);
      return GiftPayoutStatus.FAILED;
    }
    const claim = await this.prisma.liveGiftPayout.updateMany({
      where: { id: payout.id, status: { in: [GiftPayoutStatus.PENDING, GiftPayoutStatus.FAILED] } },
      data: { status: GiftPayoutStatus.PROCESSING, failureReason: null },
    });
    if (!claim.count) return GiftPayoutStatus.PROCESSING;
    try {
      await this.payments.createPayout(
        Number(new Prisma.Decimal(payout.amount).toFixed(2)),
        giftPayoutKey(payout.id, payout.attempt),
        decrypt(seller.accountNumber),
        seller.bankCode ? decrypt(seller.bankCode) : '0000',
        seller.storeName,
        '000000',
        `Regalos de lives ${payout.id.slice(0, 8).toUpperCase()}`,
      );
      return GiftPayoutStatus.PROCESSING;
    } catch (err) {
      // Error técnico: se reintenta con la MISMA clave (la pasarela deduplica)
      await this.prisma.liveGiftPayout.update({ where: { id: payout.id }, data: { status: GiftPayoutStatus.FAILED, failureReason: `GATEWAY_ERROR: ${(err as Error)?.message ?? err}`.slice(0, 500) } });
      this.logger.error(`Pago de regalos ${payout.id}: ${(err as Error)?.message ?? err}`);
      return GiftPayoutStatus.FAILED;
    }
  }

  /** Reintento del admin. Si la pasarela lo RECHAZÓ, va con clave nueva (-r<n>). */
  async retry(payoutId: string) {
    const payout = await this.prisma.liveGiftPayout.findUnique({ where: { id: payoutId } });
    if (!payout) throw new NotFoundException('Pago de regalos no encontrado');
    if (payout.status !== GiftPayoutStatus.FAILED) throw new BadRequestException('Solo se reintentan pagos fallidos');
    if (payout.failureReason?.startsWith('REJECTED')) await this.prisma.liveGiftPayout.update({ where: { id: payout.id }, data: { attempt: { increment: 1 } } });
    return { status: await this.send(payout.id) };
  }

  /**
   * Webhook PAYOUT_* con transactionId `giftpayout-…`. Devuelve false si la
   * clave no es de regalos (sigue el flujo de ventas).
   */
  async handleWebhook(transactionId: string, accepted: boolean, details?: { message?: string; reason?: string } | null): Promise<boolean> {
    const parsed = parseGiftPayoutKey(transactionId);
    if (!parsed) return false;
    const payout = await this.prisma.liveGiftPayout.findUnique({ where: { id: parsed.payoutId }, include: { seller: { select: { userId: true } } } });
    if (!payout) return true;
    if (accepted) {
      const claim = await this.prisma.liveGiftPayout.updateMany({
        where: { id: payout.id, status: { in: [GiftPayoutStatus.PROCESSING, GiftPayoutStatus.FAILED] } },
        data: { status: GiftPayoutStatus.PAID, paidAt: new Date(), failureReason: null },
      });
      if (claim.count) await this.notify(payout.seller.userId, 'Regalos pagados', `Te depositamos ${payout.amount} Bs de los regalos de tus lives.`);
      return true;
    }
    if (parsed.attempt < payout.attempt) return true; // rechazo de un intento viejo
    await this.prisma.liveGiftPayout.updateMany({
      where: { id: payout.id, status: GiftPayoutStatus.PROCESSING },
      data: { status: GiftPayoutStatus.FAILED, failureReason: `REJECTED: ${details?.message ?? details?.reason ?? 'rechazado por el banco'}`.slice(0, 500) },
    });
    await this.notify(payout.seller.userId, 'No pudimos depositar tus regalos', 'El banco rechazó el depósito. Revisa tu cuenta bancaria en la tienda.');
    return true;
  }

  // ------------------------------------------------------------------ consultas

  private nextPayoutAt(gifts: { createdAt: Date; sellerAmount: Prisma.Decimal }[], now: Date): string | null {
    let amount = new Prisma.Decimal(0);
    for (const gift of gifts) {
      amount = amount.add(gift.sellerAmount);
      if (amount.lt(GIFT_PAYOUT_MIN_BS)) continue;
      // El cron busca una fecha estrictamente posterior. El corte de retención es inclusivo.
      const eligibleAt = gift.createdAt.getTime() + GIFT_PAYOUT_HOLD_MS;
      const start = new Date(Math.max(now.getTime(), eligibleAt - 1));
      return giftPayoutSchedule.getNextDateFrom(start, GIFT_PAYOUT_ZONE).toJSDate().toISOString();
    }
    return null;
  }

  private async liveSales(sellerId: string) {
    const rows = await this.prisma.orderTicket.groupBy({
      by: ['liveId'],
      where: {
        liveId: { not: null },
        live: { sellerId },
        product: { sellerId },
        paymentStatus: { in: PAID_STATUSES },
        deletedAt: null,
      },
      _count: { _all: true },
      _sum: { totalAmount: true },
      orderBy: { liveId: 'asc' },
    });
    const liveIds = rows.flatMap(({ liveId }) => liveId === null ? [] : [liveId]);
    const lives = liveIds.length ? await this.prisma.live.findMany({
      where: { id: { in: liveIds }, sellerId },
      select: { id: true, title: true },
    }) : [];
    const titles = new Map(lives.map(({ id, title }) => [id, title]));
    let totalBs = new Prisma.Decimal(0);
    let orders = 0;
    const byLive = rows.flatMap((row) => {
      if (row.liveId === null) return [];
      const amount = row._sum.totalAmount ?? new Prisma.Decimal(0);
      const count = row._count._all;
      totalBs = totalBs.add(amount);
      orders += count;
      return [{ liveId: row.liveId, title: titles.get(row.liveId) ?? null, orders: count, totalBs: amount }];
    });
    return { totalBs, orders, byLive };
  }

  /** Ganancias de regalos y ventas pagadas en lives de la tienda. */
  async earnings(userId: string) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId }, select: { id: true } });
    if (!seller) throw new NotFoundException('Tienda no encontrada');
    const [unpaid, byStatus, recent, sales] = await Promise.all([
      this.prisma.liveGift.findMany({
        where: { sellerId: seller.id, payoutId: null },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true, sellerAmount: true, coinsTotal: true },
      }),
      this.prisma.liveGiftPayout.groupBy({ by: ['status'], where: { sellerId: seller.id }, _sum: { amount: true } }),
      this.prisma.liveGiftPayout.findMany({ where: { sellerId: seller.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
      this.liveSales(seller.id),
    ]);
    const pending = unpaid.reduce(
      (total, gift) => ({ amount: total.amount.add(gift.sellerAmount), coins: total.coins + gift.coinsTotal, gifts: total.gifts + 1 }),
      { amount: new Prisma.Decimal(0), coins: 0, gifts: 0 },
    );
    const sum = (s: GiftPayoutStatus) => byStatus.find((b) => b.status === s)?._sum.amount ?? new Prisma.Decimal(0);
    return {
      pending,
      processing: sum(GiftPayoutStatus.PROCESSING).add(sum(GiftPayoutStatus.PENDING)),
      failed: sum(GiftPayoutStatus.FAILED),
      paid: sum(GiftPayoutStatus.PAID),
      holdHours: GIFT_PAYOUT_HOLD_HOURS,
      minimumBs: GIFT_PAYOUT_MIN_BS,
      nextPayoutAt: this.nextPayoutAt(unpaid, new Date()),
      sales,
      payouts: recent.map((p) => ({ id: p.id, amount: p.amount, status: p.status, failureReason: p.failureReason, paidAt: p.paidAt, createdAt: p.createdAt })),
    };
  }

  async adminList(query: GiftPayoutsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.LiveGiftPayoutWhereInput = query.status ? { status: query.status } : {};
    const [rows, total, platform] = await Promise.all([
      this.prisma.liveGiftPayout.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit, include: { seller: { select: { id: true, storeName: true } }, _count: { select: { gifts: true } } } }),
      this.prisma.liveGiftPayout.count({ where }),
      this.prisma.liveGift.aggregate({ _sum: { amount: true, platformAmount: true, sellerAmount: true } }),
    ]);
    return {
      data: rows.map((p) => ({ id: p.id, store: p.seller, amount: p.amount, status: p.status, attempt: p.attempt, failureReason: p.failureReason, gifts: p._count.gifts, paidAt: p.paidAt, createdAt: p.createdAt })),
      totals: { giftsBs: platform._sum.amount ?? 0, platformBs: platform._sum.platformAmount ?? 0, sellersBs: platform._sum.sellerAmount ?? 0 },
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }
}
