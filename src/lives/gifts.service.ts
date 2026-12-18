import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { CoinTxType, LiveStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { avatarSelect, viewerAvatar } from './live-avatar';
import { resolveDisplayName } from '../users/display-name.util';
import { CoinsService, MSG_INSUFFICIENT_COINS } from './coins.service';
import { LivesClientService } from './lives-client.service';
import { COIN_VALUE_SETTING, DEFAULT_COIN_VALUE_BS, GIFT_MAX_QUANTITY, splitGift } from './gift-split.util';
import { MSG_LIVE_NOT_FOUND, MSG_LIVE_NOT_ON_AIR } from './lives.service';
import { SendGiftDto, UpsertGiftTypeDto } from './dto/lives.dto';

export const MSG_GIFT_NOT_FOUND = 'Regalo no encontrado';
export const MSG_GIFT_OWN_LIVE = 'No puedes enviarte regalos en tu propio live';

/**
 * Regalos de los lives (19-11-2026). El admin define cada regalo (nombre,
 * imagen, precio en monedas y % de la plataforma) y el valor en Bs de una
 * moneda. Enviar un regalo descuenta las monedas del espectador en la misma
 * transacción que registra el regalo con su reparto en Bs congelado
 * (plataforma / tienda). Lo de la tienda se paga semanal (GiftPayoutsService).
 */
@Injectable()
export class GiftsService {
  private readonly logger = new Logger(GiftsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly coins: CoinsService,
    private readonly client: LivesClientService,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  // ------------------------------------------------------------------ valor de la moneda

  async coinValue(): Promise<Prisma.Decimal> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: COIN_VALUE_SETTING } }).catch(() => null);
    const v = Number((row?.value as any)?.value ?? row?.value);
    if (Number.isFinite(v) && v > 0) return new Prisma.Decimal(v);
    const env = Number(process.env.LIVE_COIN_VALUE_BS);
    return new Prisma.Decimal(Number.isFinite(env) && env > 0 ? env : DEFAULT_COIN_VALUE_BS);
  }

  async setCoinValue(value: number) {
    await this.prisma.appSetting.upsert({ where: { key: COIN_VALUE_SETTING }, update: { value: { value } }, create: { key: COIN_VALUE_SETTING, value: { value } } });
    return { coinValueBs: (await this.coinValue()).toNumber() };
  }

  // ------------------------------------------------------------------ catálogo de regalos

  private view(g: { id: string; name: string; imageUrl: string; animationUrl: string | null; coins: number; platformPercentage: Prisma.Decimal; isActive: boolean; sortOrder: number }, admin = false) {
    return {
      id: g.id,
      name: g.name,
      imageUrl: g.imageUrl,
      animationUrl: g.animationUrl,
      coins: g.coins,
      ...(admin ? { platformPercentage: g.platformPercentage, isActive: g.isActive, sortOrder: g.sortOrder } : {}),
    };
  }

  async list() {
    const rows = await this.prisma.giftType.findMany({ where: { isActive: true, deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { coins: 'asc' }] });
    return { coinValueBs: (await this.coinValue()).toNumber(), data: rows.map((g) => this.view(g)) };
  }

  async adminList() {
    const rows = await this.prisma.giftType.findMany({ where: { deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { coins: 'asc' }] });
    const coinValue = await this.coinValue();
    return {
      coinValueBs: coinValue.toNumber(),
      data: rows.map((g) => {
        const s = splitGift(g.coins, coinValue, g.platformPercentage);
        return { ...this.view(g, true), valueBs: s.amount, platformBs: s.platformAmount, sellerBs: s.sellerAmount };
      }),
    };
  }

  async create(dto: UpsertGiftTypeDto) {
    const g = await this.prisma.giftType.create({
      data: {
        name: dto.name.trim(),
        imageUrl: dto.imageUrl,
        animationUrl: dto.animationUrl ?? null,
        coins: dto.coins,
        platformPercentage: new Prisma.Decimal(dto.platformPercentage ?? 50),
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    return this.view(g, true);
  }

  /** Cambiar precio o % no toca los regalos ya enviados (tienen su reparto congelado). */
  async update(id: string, dto: Partial<UpsertGiftTypeDto>) {
    const exists = await this.prisma.giftType.findFirst({ where: { id, deletedAt: null } });
    if (!exists) throw new NotFoundException(MSG_GIFT_NOT_FOUND);
    const g = await this.prisma.giftType.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.imageUrl !== undefined ? { imageUrl: dto.imageUrl } : {}),
        ...(dto.animationUrl !== undefined ? { animationUrl: dto.animationUrl } : {}),
        ...(dto.coins !== undefined ? { coins: dto.coins } : {}),
        ...(dto.platformPercentage !== undefined ? { platformPercentage: new Prisma.Decimal(dto.platformPercentage) } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
    return this.view(g, true);
  }

  async remove(id: string) {
    const res = await this.prisma.giftType.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date(), isActive: false } });
    if (!res.count) throw new NotFoundException(MSG_GIFT_NOT_FOUND);
    return { message: 'Regalo eliminado' };
  }

  // ------------------------------------------------------------------ enviar

  private sentView(g: { id: string; liveId: string; quantity: number; coinsTotal: number; createdAt: Date; clientRequestId: string }, balance: number | null) {
    return { giftId: g.id, liveId: g.liveId, quantity: g.quantity, coinsTotal: g.coinsTotal, clientRequestId: g.clientRequestId, createdAt: g.createdAt, balance };
  }

  /**
   * Enviar un regalo en un live EN VIVO. Atómico: o se descuentan las monedas
   * y queda el regalo, o no pasa nada. Reintentar con el mismo clientRequestId
   * devuelve el mismo regalo sin volver a descontar.
   */
  async send(userId: string, liveId: string, dto: SendGiftDto) {
    const quantity = Math.min(GIFT_MAX_QUANTITY, Math.max(1, dto.quantity ?? 1));
    const previous = await this.prisma.liveGift.findUnique({ where: { clientRequestId: dto.clientRequestId } });
    if (previous) {
      if (previous.senderUserId !== userId) throw new BadRequestException('clientRequestId ya usado');
      const w = await this.prisma.coinWallet.findUnique({ where: { userId } });
      return { ...this.sentView(previous, w?.balance ?? 0), duplicate: true };
    }
    const live = await this.prisma.live.findUnique({ where: { id: liveId }, select: { id: true, status: true, roomId: true, sellerId: true, seller: { select: { userId: true } } } });
    if (!live) throw new NotFoundException(MSG_LIVE_NOT_FOUND);
    if (live.status !== LiveStatus.LIVE) throw new BadRequestException(MSG_LIVE_NOT_ON_AIR);
    if (live.seller.userId === userId) throw new BadRequestException(MSG_GIFT_OWN_LIVE);
    const gift = await this.prisma.giftType.findFirst({ where: { id: dto.giftTypeId, isActive: true, deletedAt: null } });
    if (!gift) throw new NotFoundException(MSG_GIFT_NOT_FOUND);

    const coinsTotal = gift.coins * quantity;
    const coinValue = await this.coinValue();
    const split = splitGift(coinsTotal, coinValue, gift.platformPercentage);

    let created: { gift: Prisma.LiveGiftGetPayload<{}>; balance: number };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const balance = await this.coins.debit(tx, userId, coinsTotal);
        if (balance === null) throw new BadRequestException(MSG_INSUFFICIENT_COINS);
        const row = await tx.liveGift.create({
          data: {
            liveId,
            giftTypeId: gift.id,
            senderUserId: userId,
            sellerId: live.sellerId,
            quantity,
            coinsTotal,
            coinValue,
            amount: split.amount,
            platformPercentage: split.platformPercentage,
            platformAmount: split.platformAmount,
            sellerAmount: split.sellerAmount,
            clientRequestId: dto.clientRequestId,
          },
        });
        await tx.coinTransaction.create({ data: { userId, type: CoinTxType.GIFT_SENT, coins: -coinsTotal, balanceAfter: balance, liveGiftId: row.id } });
        await tx.live.update({ where: { id: liveId }, data: { giftsCoins: { increment: coinsTotal } } });
        return { gift: row, balance };
      });
    } catch (err) {
      // Doble toque simultáneo con el mismo id: el otro ganó; se devuelve ese
      if ((err as { code?: string })?.code === 'P2002') {
        const won = await this.prisma.liveGift.findUnique({ where: { clientRequestId: dto.clientRequestId } });
        if (won && won.senderUserId === userId) {
          const w = await this.prisma.coinWallet.findUnique({ where: { userId } });
          return { ...this.sentView(won, w?.balance ?? 0), duplicate: true };
        }
      }
      throw err;
    }

    const sender = await this.prisma.user.findUnique({ where: { id: userId }, select: { displayName: true, email: true, ...avatarSelect } });
    const event = {
      liveId,
      giftId: created.gift.id,
      giftTypeId: gift.id,
      name: gift.name,
      imageUrl: gift.imageUrl,
      animationUrl: gift.animationUrl,
      quantity,
      coinsTotal,
      sender: { userId, displayName: resolveDisplayName(sender), avatarUrl: viewerAvatar(sender) },
    };
    await this.client.pushEvent(live.roomId, 'gift.sent', event);
    this.realtime?.emitToStore(live.sellerId, 'live.gift', { ...event, sellerAmount: split.sellerAmount });
    this.realtime?.emitToUser(userId, 'coins.updated', { balance: created.balance });
    return { ...this.sentView(created.gift, created.balance), duplicate: false };
  }

  /** Resumen de regalos de un live para la tienda (ranking de quién regaló más). */
  async liveSummary(sellerUserId: string, liveId: string) {
    const live = await this.prisma.live.findUnique({ where: { id: liveId }, select: { sellerId: true, seller: { select: { userId: true } } } });
    if (!live) throw new NotFoundException(MSG_LIVE_NOT_FOUND);
    if (live.seller.userId !== sellerUserId) throw new BadRequestException('Este live no es de tu tienda');
    const [totals, top] = await Promise.all([
      this.prisma.liveGift.aggregate({ where: { liveId }, _sum: { coinsTotal: true, sellerAmount: true, amount: true }, _count: { _all: true } }),
      this.prisma.liveGift.groupBy({ by: ['senderUserId'], where: { liveId }, _sum: { coinsTotal: true }, orderBy: { _sum: { coinsTotal: 'desc' } }, take: 10 }),
    ]);
    const users = await this.prisma.user.findMany({ where: { id: { in: top.map((t) => t.senderUserId) } }, select: { id: true, displayName: true, email: true, ...avatarSelect } });
    return {
      gifts: totals._count._all,
      coins: totals._sum.coinsTotal ?? 0,
      sellerAmount: totals._sum.sellerAmount ?? new Prisma.Decimal(0),
      topSenders: top.map((t) => {
        const u = users.find((x) => x.id === t.senderUserId);
        return { userId: t.senderUserId, displayName: resolveDisplayName(u), avatarUrl: viewerAvatar(u), coins: t._sum.coinsTotal ?? 0 };
      }),
    };
  }
}
