import { messageParticipants } from './active-chat';
import { assertChatNotBlocked } from './chat-blocks.util';
import { assertStoreActive } from '../plans/store-availability';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Message, Prisma } from '@prisma/client';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { positiveNumber, readSetting, settingKeys } from '../config/app-settings';
import { CheckoutService } from '../orders/checkout.service';
import { serviceFeeFor, readServiceFeeTiers } from '../orders/service-fee.util';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { PrismaService } from '../prisma/prisma.service';
import { resolveSize } from '../products/sizes.util';
import { activeChatStage } from './active-chat';
import { ChatService } from './chat.service';
import { CreateSaleOfferDto } from './dto/sale-offer.dto';
import { saleOfferInclude, saleOfferView } from './sale-offer.view';

const participants = { buyer: { select: { userId: true } }, seller: { select: { userId: true } } } as const;

@Injectable()
export class SaleOffersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chat: ChatService,
    private readonly checkout: CheckoutService,
    private readonly intents: PaymentIntentsService,
    private readonly realtime: RealtimeHub,
  ) {}

  private async session(sessionId: string, userId: string, storeOnly = false) {
    const session = await this.prisma.chatSession.findUnique({ where: { id: sessionId }, include: participants });
    if (!session) throw new NotFoundException('Sesión no encontrada');
    const participant = await this.chat.resolveParticipant(session, userId);
    if (!participant || (storeOnly && participant === 'BUYER')) throw new ForbiddenException('No tienes permiso para esta operación');
    return session;
  }

  private emit(session: { sellerId: string; buyer: { userId: string } }, message: Message & { offer?: ReturnType<typeof saleOfferView> }) {
    this.realtime.emitToRoom(message.chatSessionId, 'newMessage', message);
    this.realtime.emitToUser(session.buyer.userId, 'inboxMessage', message);
    this.realtime.emitToStore(session.sellerId, 'storeMessage', message);
  }

  async list(sessionId: string, userId: string) {
    await this.session(sessionId, userId);
    const offers = await this.prisma.saleOffer.findMany({
      where: { chatSessionId: sessionId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], include: saleOfferInclude,
    });
    return offers.map(saleOfferView);
  }

  async create(sessionId: string, userId: string, { quantity, variantId, size }: CreateSaleOfferDto) {
    const session = await this.session(sessionId, userId, true);
    await assertChatNotBlocked(this.prisma, userId, [session.buyer.userId]);
    await assertStoreActive(this.prisma, session.sellerId);
    const [ttl, tiers] = await Promise.all([
      readSetting(this.prisma, settingKeys.saleOfferTtlHours), readServiceFeeTiers(this.prisma),
    ]);
    const { offer, message } = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.chatSession.updateMany({
        where: { id: session.id, orderId: null, stage: activeChatStage },
        data: { buyerArchivedAt: null, stage: 'POR_CONCRETAR', messageCount: { increment: 1 } },
      });
      if (!locked.count) throw new BadRequestException('El chat está cerrado o tiene una orden vinculada');
      const product = await tx.product.findFirst({
        where: { id: session.productId, status: 'ACTIVE', deletedAt: null, seller: { deletedAt: null } },
        include: { variants: true },
      });
      if (!product) throw new BadRequestException('El producto no está disponible');
      const variant = product.variants.find((item) => item.id === variantId);
      if ((variantId || product.variants.length) && !variant) throw new BadRequestException('Elige una variante de este producto');
      const selectedSize = variant ? variant.size : resolveSize(product, size, { concise: true });
      if (product.stockAvailable - product.stockReserved < quantity || (variant && variant.stockAvailable < quantity)) {
        throw new BadRequestException('Stock insuficiente');
      }
      const unitPrice = variant?.price ?? product.price;
      if (unitPrice.gt(30000)) throw new BadRequestException('El precio supera Bs 30.000');
      const subtotal = unitPrice.mul(quantity);
      const serviceFeeAmount = serviceFeeFor(subtotal, tiers);
      const totalAmount = subtotal.add(serviceFeeAmount);
      if (totalAmount.gte(100000000)) throw new BadRequestException('El importe supera el máximo admitido');
      const now = new Date();
      await tx.saleOffer.updateMany({
        where: { chatSessionId: session.id, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      const row = await tx.saleOffer.create({
        data: {
          chatSessionId: session.id, productId: product.id, variantId: variant?.id, sellerId: session.sellerId,
          buyerId: session.buyerId, size: selectedSize, quantity, unitPrice, serviceFeeAmount, totalAmount,
          expiresAt: new Date(now.getTime() + positiveNumber(ttl, 24) * 3600000),
        },
        include: saleOfferInclude,
      });
      const message = await tx.message.create({
        include: messageParticipants,
        data: { chatSessionId: session.id, senderId: userId, kind: 'SALE_OFFER', content: 'Tarjeta de venta', meta: { offerId: row.id } },
      });
      return { offer: saleOfferView(row), message };
    });
    this.emit(session, { ...message, offer });
    return offer;
  }

  async cancel(offerId: string, userId: string) {
    const offer = await this.prisma.saleOffer.findUnique({ where: { id: offerId } });
    if (!offer) throw new NotFoundException('Tarjeta no encontrada');
    const session = await this.session(offer.chatSessionId, userId, true);
    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await this.closePending(tx, offer, 'CANCELLED');
      if (!changed) throw new BadRequestException('La tarjeta ya no está pendiente');
      const updated = await tx.saleOffer.findUniqueOrThrow({ where: { id: offer.id }, include: saleOfferInclude });
      return { offer: saleOfferView(updated), message: changed };
    });
    this.emit(session, result.message);
    return result.offer;
  }

  async pay(offerId: string, userId: string) {
    const load = () => this.prisma.saleOffer.findUnique({
      where: { id: offerId },
      include: {
        ...saleOfferInclude,
        chatSession: { select: { buyer: { select: { userId: true } } } },
        order: { omit: { unitCost: true, costAmount: true, sourceSaleOfferId: true }, include: { paymentIntent: { omit: { providerRef: true } } } },
      },
    });
    let offer = await load();
    if (!offer) throw new NotFoundException('Tarjeta no encontrada');
    if (offer.chatSession.buyer.userId !== userId) throw new ForbiddenException('Solo el comprador puede pagar la tarjeta');
    const livePayment = (row: typeof offer) => {
      if (row?.status !== 'PAYING' || !row.order) return null;
      const { paymentIntent, ...order } = row.order;
      return paymentIntent.status === 'AWAITING_PAYMENT' && paymentIntent.qrExpiresAt > new Date()
        ? { order, paymentIntent } : null;
    };
    const existing = livePayment(offer);
    if (existing) return existing;
    if (offer.status === 'PAYING' && offer.order?.paymentIntent.status === 'AWAITING_PAYMENT') {
      await this.intents.releaseUnpaid(offer.order.paymentIntent.id);
      offer = await load();
    }
    if (offer?.status !== 'PENDING' || offer.expiresAt <= new Date()) throw new BadRequestException('La tarjeta ya no está disponible');
    try {
      const { orders, paymentIntent } = await this.checkout.checkoutSaleOffer(userId, offer, offer.size ?? offer.variant?.size ?? null);
      return { order: orders[0], paymentIntent };
    } catch (error) {
      const concurrentPayment = livePayment(await load());
      if (concurrentPayment) return concurrentPayment;
      throw error;
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async expirePending() {
    const offers = await this.prisma.saleOffer.findMany({
      where: { status: 'PENDING', expiresAt: { lte: new Date() } },
      select: { id: true, chatSessionId: true, chatSession: { select: { sellerId: true, buyer: { select: { userId: true } } } } },
    });
    for (const offer of offers) {
      const message = await this.prisma.$transaction((tx) => this.closePending(tx, offer, 'EXPIRED'));
      if (message) this.emit(offer.chatSession, message);
    }
  }

  private async closePending(tx: Prisma.TransactionClient, offer: { id: string; chatSessionId: string }, status: 'CANCELLED' | 'EXPIRED') {
    await tx.chatSession.update({ where: { id: offer.chatSessionId }, data: { updatedAt: new Date() } });
    const expiresAt = status === 'EXPIRED' ? { lte: new Date() } : undefined;
    const changed = await tx.saleOffer.updateMany({
      where: { id: offer.id, status: 'PENDING', expiresAt }, data: { status },
    });
    if (!changed.count) return null;
    await tx.chatSession.updateMany({ where: { id: offer.chatSessionId }, data: { buyerArchivedAt: null, ...(status === 'EXPIRED' ? { sellerArchivedAt: null } : {}) } });
    return tx.message.create({
      include: messageParticipants,
      data: {
        chatSessionId: offer.chatSessionId, kind: 'SYSTEM',
        content: status === 'CANCELLED' ? 'La tienda canceló la tarjeta de venta' : 'La tarjeta de venta venció',
        meta: { offerId: offer.id },
      },
    });
  }
}
