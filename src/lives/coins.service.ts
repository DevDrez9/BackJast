import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { CoinTxType, IntentStatus, PaymentPurpose, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentIntentsService, money } from '../payments/payment-intents.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { AdjustCoinsDto, CoinHistoryQueryDto, UpsertCoinPackageDto } from './dto/lives.dto';

export const MSG_INSUFFICIENT_COINS = 'No tienes monedas suficientes. Recarga para enviar este regalo.';
export const MSG_COIN_PACKAGE_NOT_FOUND = 'Paquete de monedas no encontrado';

/**
 * Monedas prepagadas (19-11-2026). El usuario recarga con QR (PaymentIntent
 * purpose COINS) y gasta las monedas en regalos de los lives. El saldo vive en
 * CoinWallet (con CHECK balance >= 0) y cada movimiento queda en CoinTransaction:
 * - la recarga se acredita una sola vez por intent (paymentIntentId único);
 * - el regalo se descuenta una sola vez por toque (clientRequestId único).
 * Las monedas no se devuelven en dinero (solo ajustes del admin).
 */
@Injectable()
export class CoinsService {
  private readonly logger = new Logger(CoinsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentIntents: PaymentIntentsService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  private packageView(p: { id: string; name: string; coins: number; bonusCoins: number; price: Prisma.Decimal; isActive?: boolean; sortOrder?: number }) {
    return { id: p.id, name: p.name, coins: p.coins, bonusCoins: p.bonusCoins, totalCoins: p.coins + p.bonusCoins, price: p.price, isActive: p.isActive, sortOrder: p.sortOrder };
  }

  listPackages() {
    return this.prisma.coinPackage
      .findMany({ where: { isActive: true, deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }] })
      .then((rows) => rows.map((p) => this.packageView(p)));
  }

  async wallet(userId: string) {
    const w = await this.prisma.coinWallet.findUnique({ where: { userId } });
    const pending = await this.prisma.paymentIntent.findMany({
      where: { purpose: PaymentPurpose.COINS, coinUserId: userId, status: IntentStatus.AWAITING_PAYMENT, qrExpiresAt: { gt: new Date() } },
      select: { id: true, coins: true, totalAmount: true, qrExpiresAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return { balance: w?.balance ?? 0, pendingPurchases: pending };
  }

  async history(userId: string, query: CoinHistoryQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where = { userId };
    const [rows, total] = await Promise.all([
      this.prisma.coinTransaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { liveGift: { select: { liveId: true, quantity: true, giftType: { select: { name: true, imageUrl: true } }, live: { select: { title: true } } } } },
      }),
      this.prisma.coinTransaction.count({ where }),
    ]);
    return {
      data: rows.map((t) => ({
        id: t.id,
        type: t.type,
        coins: t.coins,
        balanceAfter: t.balanceAfter,
        note: t.note,
        createdAt: t.createdAt,
        gift: t.liveGift ? { liveId: t.liveGift.liveId, liveTitle: t.liveGift.live.title, name: t.liveGift.giftType.name, imageUrl: t.liveGift.giftType.imageUrl, quantity: t.liveGift.quantity } : null,
      })),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /** QR para recargar monedas. Si ya hay un QR vigente del mismo paquete se devuelve ese. */
  async purchase(userId: string, packageId: string) {
    const pkg = await this.prisma.coinPackage.findFirst({ where: { id: packageId, isActive: true, deletedAt: null } });
    if (!pkg) throw new NotFoundException(MSG_COIN_PACKAGE_NOT_FOUND);
    const coins = pkg.coins + pkg.bonusCoins;
    const live = await this.prisma.paymentIntent.findFirst({
      where: { purpose: PaymentPurpose.COINS, coinUserId: userId, coinPackageId: pkg.id, status: IntentStatus.AWAITING_PAYMENT, qrExpiresAt: { gt: new Date(Date.now() + 60_000) } },
      orderBy: { createdAt: 'desc' },
    });
    const intent =
      live ??
      (await (async () => {
        const id = randomUUID();
        const value = money(pkg.price);
        const qr = await this.paymentIntents.generateQr(id, value, `Recarga ${coins} monedas`);
        return this.prisma.paymentIntent.create({
          data: {
            id,
            purpose: PaymentPurpose.COINS,
            coinUserId: userId,
            coinPackageId: pkg.id,
            coins,
            itemsAmount: value,
            totalAmount: value,
            qrCodeUrl: qr.qrCodeUrl,
            qrExpiresAt: qr.qrExpiresAt,
          },
        });
      })());
    return {
      message: live ? 'Ya tienes un QR vigente para este paquete' : 'Escanea el QR para recargar tus monedas',
      package: this.packageView(pkg),
      payment: { id: intent.id, status: intent.status, totalAmount: intent.totalAmount, qrCodeUrl: intent.qrCodeUrl, qrExpiresAt: intent.qrExpiresAt, coins: intent.coins },
    };
  }

  /**
   * Webhook QR_PAYMENT_COMPLETED de un intent COINS. Acredita aunque el QR ya
   * se hubiera vencido o cancelado (el dinero entró: las monedas son del
   * usuario). Idempotente: un segundo webhook no acredita de nuevo.
   */
  async handlePaid(intentId: string, payment: { reference?: string | null; amount?: Prisma.Decimal.Value | null; raw?: unknown }): Promise<'CREDITED' | 'NOT_AWAITING' | 'AMOUNT_MISMATCH'> {
    const intent = await this.prisma.paymentIntent.findUnique({ where: { id: intentId } });
    if (!intent || intent.purpose !== PaymentPurpose.COINS || !intent.coinUserId || !intent.coins) return 'NOT_AWAITING';
    if (payment.amount != null && !new Prisma.Decimal(payment.amount).equals(intent.totalAmount)) {
      this.logger.error(`Recarga de monedas ${intent.id}: monto ${payment.amount} distinto de ${intent.totalAmount}`);
      return 'AMOUNT_MISMATCH';
    }
    const userId = intent.coinUserId;
    const coins = intent.coins;
    const balance = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.paymentIntent.updateMany({
        where: { id: intent.id, status: { in: [IntentStatus.AWAITING_PAYMENT, IntentStatus.EXPIRED, IntentStatus.CANCELLED] } },
        data: { status: IntentStatus.PAID, paidAt: new Date(), providerRef: payment.reference ?? null },
      });
      if (!claim.count) return null;
      const balanceAfter = await this.credit(tx, userId, coins);
      await tx.coinTransaction.create({ data: { userId, type: CoinTxType.PURCHASE, coins, balanceAfter, paymentIntentId: intent.id, note: 'Recarga con QR' } });
      await tx.paymentLog.create({
        data: { paymentIntentId: intent.id, eventType: 'PAYMENT_RECEIVED', amount: intent.totalAmount, providerRef: payment.reference ?? null, idempotencyKey: `coins-${intent.id}`, ...(payment.raw != null ? { rawPayload: payment.raw as any } : {}) },
      });
      return balanceAfter;
    });
    if (balance === null) return 'NOT_AWAITING';
    this.realtime?.emitToUser(userId, 'coins.credited', { paymentIntentId: intent.id, coins, balance });
    this.realtime?.emitToUser(userId, 'payment.confirmed', { paymentIntentId: intent.id, purpose: PaymentPurpose.COINS });
    try {
      await this.notifications?.createNotification(userId, 'Recarga confirmada', `Se acreditaron ${coins} monedas. Saldo: ${balance}.`, 'PAYMENT', '/coins');
    } catch (err) {
      this.logger.warn(`Aviso de recarga ${intent.id}: ${(err as Error)?.message ?? err}`);
    }
    return 'CREDITED';
  }

  /** Suma monedas (crea la billetera si no existe). Devuelve el saldo nuevo. */
  async credit(tx: Prisma.TransactionClient, userId: string, coins: number): Promise<number> {
    const rows = await tx.$queryRaw<{ balance: number }[]>`
      INSERT INTO "CoinWallet" ("userId", "balance", "createdAt", "updatedAt")
      VALUES (${userId}, ${coins}, NOW(), NOW())
      ON CONFLICT ("userId") DO UPDATE SET "balance" = "CoinWallet"."balance" + EXCLUDED."balance", "updatedAt" = NOW()
      RETURNING "balance"`;
    return Number(rows[0].balance);
  }

  /** Resta monedas solo si alcanza el saldo (atómico). null = saldo insuficiente. */
  async debit(tx: Prisma.TransactionClient, userId: string, coins: number): Promise<number | null> {
    const rows = await tx.$queryRaw<{ balance: number }[]>`
      UPDATE "CoinWallet" SET "balance" = "balance" - ${coins}, "updatedAt" = NOW()
      WHERE "userId" = ${userId} AND "balance" >= ${coins}
      RETURNING "balance"`;
    return rows.length ? Number(rows[0].balance) : null;
  }

  // ------------------------------------------------------------------ admin

  adminPackages() {
    return this.prisma.coinPackage
      .findMany({ where: { deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }] })
      .then((rows) => rows.map((p) => this.packageView(p)));
  }

  async createPackage(dto: UpsertCoinPackageDto) {
    const p = await this.prisma.coinPackage.create({
      data: { name: dto.name.trim(), coins: dto.coins, bonusCoins: dto.bonusCoins ?? 0, price: money(dto.price), isActive: dto.isActive ?? true, sortOrder: dto.sortOrder ?? 0 },
    });
    return this.packageView(p);
  }

  async updatePackage(id: string, dto: Partial<UpsertCoinPackageDto>) {
    const exists = await this.prisma.coinPackage.findFirst({ where: { id, deletedAt: null } });
    if (!exists) throw new NotFoundException(MSG_COIN_PACKAGE_NOT_FOUND);
    // Los QR ya emitidos conservan sus monedas (PaymentIntent.coins)
    const p = await this.prisma.coinPackage.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.coins !== undefined ? { coins: dto.coins } : {}),
        ...(dto.bonusCoins !== undefined ? { bonusCoins: dto.bonusCoins } : {}),
        ...(dto.price !== undefined ? { price: money(dto.price) } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
    return this.packageView(p);
  }

  async deletePackage(id: string) {
    const res = await this.prisma.coinPackage.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date(), isActive: false } });
    if (!res.count) throw new NotFoundException(MSG_COIN_PACKAGE_NOT_FOUND);
    return { message: 'Paquete eliminado' };
  }

  /** Ajuste manual (+/−) con nota; nunca deja el saldo negativo. */
  async adjust(adminId: string, dto: AdjustCoinsDto) {
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId }, select: { id: true } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    const balance = await this.prisma.$transaction(async (tx) => {
      const after = dto.coins > 0 ? await this.credit(tx, dto.userId, dto.coins) : await this.debit(tx, dto.userId, -dto.coins);
      if (after === null) throw new BadRequestException('El ajuste dejaría el saldo en negativo');
      await tx.coinTransaction.create({ data: { userId: dto.userId, type: CoinTxType.ADJUSTMENT, coins: dto.coins, balanceAfter: after, note: `${dto.note.trim()} (admin ${adminId})`.slice(0, 300) } });
      return after;
    });
    this.realtime?.emitToUser(dto.userId, 'coins.updated', { balance });
    return { userId: dto.userId, balance };
  }
}
