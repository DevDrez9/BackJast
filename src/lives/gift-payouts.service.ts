import { assertStoreActive } from '../plans/store-availability';
import { PaymentProviderException } from '../payments/payment-provider.exception';
import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { GiftPayoutStatus, Prisma } from '@prisma/client';
import { positiveNumber, readSetting, settingKeys } from '../config/app-settings';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PAID_STATUSES } from '../orders/checkout.service';
import { decrypt } from '../utils/encryption.util';
import { giftPayoutKey, parseGiftPayoutKey } from './gift-split.util';
import { GiftPayoutsQueryDto } from './dto/lives.dto';

/** Horas que un regalo espera antes de entrar a un pago (margen para revisar fraude con QR). */
export const GIFT_PAYOUT_HOLD_HOURS = Number(process.env.GIFT_PAYOUT_HOLD_HOURS) || 72;
const GIFT_PAYOUT_HOLD_MS = GIFT_PAYOUT_HOLD_HOURS * 60 * 60_000;
const ACTIVE_PAYOUTS: GiftPayoutStatus[] = [GiftPayoutStatus.PENDING, GiftPayoutStatus.PROCESSING];

@Injectable()
export class GiftPayoutsService {
  private readonly logger = new Logger(GiftPayoutsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  private async notify(userId: string | null | undefined, title: string, message: string) {
    if (!userId) return;
    try {
      await this.notifications?.createNotification(userId, title, message, 'PAYMENT', '/stores/me/lives/earnings');
    } catch (err) {
      this.logger.warn(`Aviso de pago de regalos: ${(err as Error)?.message ?? err}`);
    }
  }

  private async minimumBs() {
    return positiveNumber(await readSetting(this.prisma, settingKeys.giftPayoutMinBs), 1000);
  }

  async withdraw(userId: string) {
    const minimum = await this.minimumBs();
    const payout = await this.prisma.$transaction(async (tx) => {
      const [seller] = await tx.$queryRaw<{ id: string; accountNumber: string | null }[]>`
        SELECT "id", "accountNumber" FROM "SellerProfile" WHERE "userId" = ${userId} FOR UPDATE
      `;
      if (!seller) throw new NotFoundException('Tienda no encontrada');
      if (!seller.accountNumber) throw new BadRequestException('La tienda no tiene cuenta bancaria');
      if (await tx.liveGiftPayout.findFirst({ where: { sellerId: seller.id, status: { in: ACTIVE_PAYOUTS } } })) {
        throw new BadRequestException('Ya tienes un retiro en proceso');
      }
      const where = { sellerId: seller.id, payoutId: null, createdAt: { lte: new Date(Date.now() - GIFT_PAYOUT_HOLD_MS) } };
      const gifts = await tx.liveGift.findMany({ where, select: { id: true, sellerAmount: true } });
      const amount = gifts.reduce((sum, gift) => sum.add(gift.sellerAmount), new Prisma.Decimal(0));
      if (amount.lt(minimum)) {
        throw new BadRequestException(`Necesitas al menos ${new Intl.NumberFormat('de-DE').format(minimum)} Bs para retirar`);
      }
      const created = await tx.liveGiftPayout.create({ data: { sellerId: seller.id, amount } });
      await tx.liveGift.updateMany({ where: { id: { in: gifts.map(({ id }) => id) } }, data: { payoutId: created.id } });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    return { id: payout.id, amount: payout.amount, status: await this.send(payout.id), createdAt: payout.createdAt };
  }

  /** Envía un retiro pendiente. El admin puede recuperar un error técnico con la misma clave. */
  private async startSend(payoutId: string, retry: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const initial = await tx.liveGiftPayout.findUnique({ where: { id: payoutId }, select: { sellerId: true } });
      if (!initial) throw new NotFoundException('Pago de regalos no encontrado');
      await tx.$queryRaw`SELECT "id" FROM "SellerProfile" WHERE "id" = ${initial.sellerId} FOR UPDATE`;
      const payout = await tx.liveGiftPayout.findUniqueOrThrow({ where: { id: payoutId }, include: { seller: true } });
      const { seller } = payout;
      if (payout.status !== GiftPayoutStatus.PENDING && !(retry && payout.status === GiftPayoutStatus.FAILED)) {
        if (retry) throw new BadRequestException('Solo se reintentan pagos pendientes o fallidos');
        return { status: payout.status };
      }
      if (payout.status === GiftPayoutStatus.FAILED) {
        if (!(await tx.liveGift.count({ where: { payoutId } }))) {
          throw new BadRequestException('El saldo ya está disponible para un nuevo retiro');
        }
        if (await tx.liveGiftPayout.findFirst({ where: { id: { not: payoutId }, sellerId: seller.id, status: { in: ACTIVE_PAYOUTS } } })) {
          throw new BadRequestException('Ya tienes un retiro en proceso');
        }
      }

      if (!seller.accountNumber) {
        await tx.liveGiftPayout.update({ where: { id: payoutId }, data: { status: GiftPayoutStatus.FAILED, failureReason: 'NO_BANK_ACCOUNT: la tienda no tiene cuenta bancaria' } });
        await tx.liveGift.updateMany({ where: { payoutId }, data: { payoutId: null } });
        return { status: GiftPayoutStatus.FAILED };
      }

      const attempt = payout.attempt + (payout.failureReason?.startsWith('REJECTED') ? 1 : 0);
      const claim = await tx.liveGiftPayout.updateMany({
        where: { id: payoutId, status: payout.status, attempt: payout.attempt },
        data: { status: GiftPayoutStatus.PROCESSING, attempt, failureReason: null },
      });
      if (!claim.count) return { status: GiftPayoutStatus.PROCESSING };
      return { payout, attempt, accountNumber: seller.accountNumber };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  async send(payoutId: string, retry = false): Promise<GiftPayoutStatus> {
    const claim = await this.startSend(payoutId, retry);
    if (!claim.payout) return claim.status;
    const { payout, attempt, accountNumber } = claim;
    const { seller } = payout;
    const key = giftPayoutKey(payoutId, attempt);
    try {
      await this.payments.createPayout(
        Number(payout.amount.toFixed(2)), key, decrypt(accountNumber),
        seller.bankCode ? decrypt(seller.bankCode) : '0000',
        seller.storeName, '000000', `Regalos de lives ${payoutId.slice(0, 8).toUpperCase()}`,
      );
      return GiftPayoutStatus.PROCESSING;
    } catch (error) {
      if (error instanceof PaymentProviderException && error.rejected) {
        await this.handleWebhook(key, false, { reason: error.providerMessage });
      } else {
        // Un timeout puede ocultar un depósito enviado. El reintento conserva la clave.
        await this.prisma.liveGiftPayout.updateMany({
          where: { id: payoutId, attempt, status: GiftPayoutStatus.PROCESSING },
          data: { status: GiftPayoutStatus.FAILED, failureReason: `GATEWAY_ERROR: ${String(error)}`.slice(0, 500) },
        });
        this.logger.error(`Pago de regalos ${payoutId}: ${String(error)}`);
      }
      const latest = await this.prisma.liveGiftPayout.findUniqueOrThrow({ where: { id: payoutId }, select: { status: true } });
      return latest.status;
    }
  }

  async retry(payoutId: string) {
    return { status: await this.send(payoutId, true) };
  }

  async handleWebhook(transactionId: string, accepted: boolean, details?: { message?: string; reason?: string } | null): Promise<boolean> {
    const parsed = parseGiftPayoutKey(transactionId);
    if (!parsed) return false;
    const payout = await this.prisma.liveGiftPayout.findUnique({
      where: { id: parsed.payoutId },
      include: { seller: { select: { userId: true } } },
    });
    if (!payout || parsed.attempt !== payout.attempt) return true;

    const where: Prisma.LiveGiftPayoutWhereInput = {
      id: payout.id,
      attempt: parsed.attempt,
      OR: [
        { status: GiftPayoutStatus.PROCESSING },
        { status: GiftPayoutStatus.FAILED, failureReason: { startsWith: 'GATEWAY_ERROR:' } },
      ],
    };
    if (accepted) {
      const claim = await this.prisma.liveGiftPayout.updateMany({
        where,
        data: { status: GiftPayoutStatus.PAID, paidAt: new Date(), failureReason: null },
      });
      if (claim.count) await this.notify(payout.seller.userId, 'Regalos pagados', `Te depositamos ${payout.amount} Bs de los regalos de tus lives.`);
      return true;
    }

    const released = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.liveGiftPayout.updateMany({
        where,
        data: {
          status: GiftPayoutStatus.FAILED,
          failureReason: `REJECTED: ${details?.message ?? details?.reason ?? 'rechazado por el banco'}`.slice(0, 500),
        },
      });
      if (claim.count) await tx.liveGift.updateMany({ where: { payoutId: payout.id }, data: { payoutId: null } });
      return claim.count > 0;
    });
    if (released) await this.notify(payout.seller.userId, 'No pudimos depositar tus regalos', 'El banco rechazó el depósito. Revisa tu cuenta bancaria en la tienda.');
    return true;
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
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId }, select: { id: true, accountNumber: true } });
    if (!seller) throw new NotFoundException('Tienda no encontrada');
    await assertStoreActive(this.prisma, seller.id);
    const [unpaid, byStatus, recent, sales, minimumBs, giftsByLive] = await Promise.all([
      this.prisma.liveGift.findMany({
        where: { sellerId: seller.id, payoutId: null },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true, sellerAmount: true, coinsTotal: true },
      }),
      this.prisma.liveGiftPayout.groupBy({ by: ['status'], where: { sellerId: seller.id }, _sum: { amount: true } }),
      this.prisma.liveGiftPayout.findMany({ where: { sellerId: seller.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
      this.liveSales(seller.id),
      this.minimumBs(),
      this.prisma.liveGift.groupBy({
        by: ['liveId'],
        where: { sellerId: seller.id },
        orderBy: { liveId: 'asc' },
        _sum: { amount: true, platformAmount: true, sellerAmount: true },
      }),
    ]);
    const pending = unpaid.reduce(
      (total, gift) => ({ amount: total.amount.add(gift.sellerAmount), coins: total.coins + gift.coinsTotal, gifts: total.gifts + 1 }),
      { amount: new Prisma.Decimal(0), coins: 0, gifts: 0 },
    );
    const sum = (status: GiftPayoutStatus) => byStatus.find((group) => group.status === status)?._sum.amount ?? new Prisma.Decimal(0);
    const cutoff = Date.now() - GIFT_PAYOUT_HOLD_MS;
    const available = unpaid.reduce((total, gift) => gift.createdAt.getTime() <= cutoff ? total.add(gift.sellerAmount) : total, new Prisma.Decimal(0));
    const missingBs = Prisma.Decimal.max(new Prisma.Decimal(minimumBs).sub(available), 0);
    const titles = giftsByLive.length ? await this.prisma.live.findMany({
      where: { id: { in: giftsByLive.map(({ liveId }) => liveId) }, sellerId: seller.id },
      select: { id: true, title: true },
    }) : [];
    const titleById = new Map(titles.map(({ id, title }) => [id, title]));
    return {
      pending,
      processing: sum(GiftPayoutStatus.PROCESSING).add(sum(GiftPayoutStatus.PENDING)),
      failed: sum(GiftPayoutStatus.FAILED),
      paid: sum(GiftPayoutStatus.PAID),
      holdHours: GIFT_PAYOUT_HOLD_HOURS,
      available,
      minimumBs,
      missingBs,
      canWithdraw: missingBs.isZero() && Boolean(seller.accountNumber) && !byStatus.some(({ status }) => ACTIVE_PAYOUTS.includes(status)),
      byLive: giftsByLive.map(({ liveId, _sum }) => ({
        liveId,
        title: titleById.get(liveId) ?? null,
        grossBs: _sum.amount,
        platformBs: _sum.platformAmount,
        netBs: _sum.sellerAmount,
      })),
      sales,
      payouts: recent.map(({ id, amount, status, failureReason, paidAt, createdAt }) => ({ id, amount, status, failureReason, paidAt, createdAt })),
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
