import { assertChatNotBlocked } from './chat-blocks.util';
import { resolveSellerTerms } from '../plans/commission.util';
import { assertStoreActive, assertStoreVisible } from '../plans/store-availability';
import { activeChatStage, chatParticipants, findActiveChat, messageParticipants } from './active-chat';
import { activeSaleOffer, saleOfferInclude, saleOfferView } from './sale-offer.view';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NotificationsService } from '../notifications/notifications.service';
import { Injectable, NotFoundException, BadRequestException, ConflictException, ForbiddenException, Inject, Logger, Optional } from '@nestjs/common';
import { ChatStage, DeliveryType, MessageKind, PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ChatRole } from './dto/list-chat-sessions.dto';
import { findStoreForUser, getStoreAccess } from '../common/utils/store-access.util';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { DeliveryPricingService } from '../delivery/delivery-pricing.service';
import { buildAutoReplyText } from './auto-reply';
import { resolveDisplayName } from '../users/display-name.util';

/** Tipos de mensaje que cuentan como "no leído" para cada lado. */
const UNREAD_FOR_BUYER: MessageKind[] = [MessageKind.SELLER, MessageKind.STAFF, MessageKind.AUTO_REPLY, MessageKind.SYSTEM, MessageKind.SALE_OFFER, MessageKind.PAYMENT_QR];
const UNREAD_FOR_STORE: MessageKind[] = [MessageKind.BUYER, MessageKind.PAYMENT_PROOF];
const PAYMENT_PROOF_CONTENT = 'Comprobante de pago';
const PAYMENT_QR_CONTENT = 'QR de pago';
const AUTO_PAYMENT_QR_INTERVAL_MS = 10 * 60 * 1000;
type MessageLocation = { lat: number; lng: number; label?: string };

function isChatUpload(imageUrl: string): boolean {
  const base = URL.parse(process.env.STORAGE_PUBLIC_URL?.trim() ?? '');
  const url = URL.parse(imageUrl);
  if (!base || !url || url.protocol !== 'https:' || url.origin !== base.origin || url.username || url.password) return false;
  const prefix = base.pathname.replace(/\/+$/, '') + '/';
  return url.pathname.startsWith(prefix) && /^(?:uploads\/)?chat\/.*[^/]$/.test(url.pathname.slice(prefix.length));
}

function currentPaymentQr(store: { paymentQrUrl: string | null; paymentQrExpiresAt: Date | null }, now: Date) {
  if (!store.paymentQrUrl || !store.paymentQrExpiresAt || store.paymentQrExpiresAt <= now) return null;
  return { imageUrl: store.paymentQrUrl, expiresAt: store.paymentQrExpiresAt.toISOString() };
}

const CHAT_AMOUNT = /\b(?:(?:Bs|BOB)\.?\s*\d+(?:[.,]\d+)*|\d+(?:[.,]\d+)*\s*(?:Bs|BOB|bolivianos?)\b)/;
const CHAT_DATE = /(?<![\d./+-])(?:(?:0?[1-9]|[12]\d|3[01])[-/.](?:0?[1-9]|1[0-2])[-/.](?:19|20)\d{2}|(?:19|20)\d{2}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01]))(?![\d/-]|\.\d)/;
const CHAT_CONTACT = /\b(?:https?:\/\/)?(?:w\s*a\s*\.\s*m\s*e|t\.me)\b(?:\/[^\s]*)?|\b[\w.+%-]+@[\w.-]+\.[a-z]{2,}\b|\b(?:escr[ií]beme|ll[aá]mame|cont[aá]ctame)\s+al\b|\bmi\s+(?:n[uú]mero|celular|tel[eé]fono)\b|(?:\+591[ .-]*)?\d(?:[ .-]*\d){6,}/;
const CHAT_REDACTION = new RegExp('(' + CHAT_AMOUNT.source + '|' + CHAT_DATE.source + ')|' + CHAT_CONTACT.source, 'gi');

export const MSG_NOT_ORDER_STORE = 'Solo la tienda de la orden (dueño o encargado) puede iniciar este chat';
export const MSG_ORDER_NOT_PAID = 'La orden todavía no fue pagada';

/** Rol de quien participa en una conversación. */
export class VideoAlreadyHandled extends Error {}
export type VideoMeta = { type: 'video'; videoId: string; url: string; posterUrl: string; width: number; height: number; durationMs: number };
export type ChatParticipant = 'BUYER' | 'SELLER' | 'STAFF';

/** Inicio de la hora (UTC) para el rollup de métricas por hora. */
export function hourBucket(date: Date): Date {
  const d = new Date(date);
  d.setUTCMinutes(0, 0, 0);
  return d;
}

function publicSession<T extends { buyerArchivedAt: Date | null; sellerArchivedAt: Date | null }>({
  buyerArchivedAt, sellerArchivedAt, ...session
}: T) {
  return session;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly pricing?: DeliveryPricingService,
    @Optional() private readonly realtime?: RealtimeHub,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() @Inject(CACHE_MANAGER) private readonly cache?: Cache,
  ) {}

  /**
   * Quién es el usuario en la sesión: el comprador, el dueño de la tienda o
   * un encargado activo de esa tienda. null si no participa.
   */
  async resolveParticipant(
    session: { sellerId: string; buyer: { userId: string }; seller: { userId: string } },
    userId: string,
  ): Promise<ChatParticipant | null> {
    if (session.buyer.userId === userId) return 'BUYER';
    if (session.seller.userId === userId) return 'SELLER';
    const staff = await this.prisma.storeStaff.findUnique({ where: { userId } });
    if (staff && staff.isActive && staff.sellerId === session.sellerId) return 'STAFF';
    return null;
  }

  filterContent(content: string): string {
    // Se reconocen primero los montos y fechas completos para separar números adyacentes.
    return content.replace(CHAT_REDACTION, (match, amountOrDate: string | undefined) => amountOrDate ? match : '•••');
  }

  isMessageFlagged(content: string): boolean {
    return this.filterContent(content) !== content;
  }

  @Cron(CronExpression.EVERY_HOUR)
  async reactivateExpiredSuspensions() {
    return this.prisma.user.updateMany({
      where: { status: 'SUSPENDED', suspendedUntil: { lte: new Date() } },
      data: { status: 'ACTIVE', suspendedUntil: null },
    });
  }

  /**
   * Defensa en profundidad: el chat es texto plano. Quitamos cualquier tag HTML
   * por si el frontend llegara a renderizar el contenido sin escapar (XSS
   * almacenado). También recorta espacios y aplica un tope de longitud como
   * respaldo del límite ya impuesto por el DTO.
   */
  private sanitizeContent(content: string): string {
    return content.replace(/<[^>]*>/g, '').trim().slice(0, 2000);
  }

  async getOrCreateSession(buyerId: string, sellerId: string, productId: string) {
    const key = { buyerId, sellerId, productId };
    return this.withActiveChatRetry(async (tx) => {
      return await findActiveChat(tx, key, chatParticipants) ?? tx.chatSession.create({ data: key, include: chatParticipants });
    });
  }

  private async withActiveChatRetry<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(operation);
    } catch (error) {
      if (error.code !== 'P2002') throw error;
      return this.prisma.$transaction(operation);
    }
  }

  /**
   * Punto de entrada para que un comprador inicie (o recupere) una
   * conversación sobre un producto concreto.
   */
  async createSessionForBuyer(userId: string, productId: string) {
    // deletedAt: null en ambas consultas — igual que hace OrdersService en
    // createOrder — para no dejar iniciar chats nuevos sobre un perfil de
    // comprador o un producto ya dados de baja (soft delete). El historial
    // de sesiones/mensajes ya existentes sigue siendo consultable aunque el
    // producto se borre después: eso es intencional, no un descuido.
    const buyerProfile = await this.prisma.buyerProfile.findUnique({ where: { userId, deletedAt: null } });
    if (!buyerProfile) {
      throw new BadRequestException('Solo un comprador puede iniciar una consulta de chat');
    }

    const product = await this.prisma.product.findUnique({
      where: { id: productId, deletedAt: null },
      include: { seller: true },
    });
    if (!product) throw new NotFoundException('Producto no encontrado');
    if (product.seller.deletedAt) {
      throw new BadRequestException('El vendedor ya no está disponible');
    }

    if (product.seller.userId === userId) {
      throw new BadRequestException('No puedes iniciar un chat contigo mismo sobre tu propio producto');
    }

    const key = { buyerId: buyerProfile.id, sellerId: product.sellerId, productId: product.id };
    const greeting = this.filterContent(this.sanitizeContent(product.chatGreeting ?? ''));
    return this.withActiveChatRetry(async (tx) => {
      await assertChatNotBlocked(tx, userId, [product.seller.userId]);
      await assertStoreVisible(tx, product.sellerId);
      const existing = await findActiveChat(tx, key, chatParticipants);
      if (existing) return { ...publicSession(existing), isNew: false, autoReply: null };

      const session = await tx.chatSession.create({ data: key, include: chatParticipants });
      const autoReply = greeting
        ? await tx.message.create({ include: messageParticipants, data: { chatSessionId: session.id, senderId: null, kind: MessageKind.AUTO_REPLY, content: greeting } })
        : product.seller.autoReplyEnabled ? await this.createAutoReply(session.id, product.id, buyerProfile.id, tx) : null;
      return { ...publicSession(session), isNew: true, autoReply };
    });
  }

  /**
   * La tienda (dueño o encargado) abre o recupera el chat con el comprador de
   * una orden suya ya pagada (p. ej. falta stock o talla equivocada). Misma
   * sesión única por (comprador, tienda, producto) que usa el comprador; queda
   * vinculada a la orden si la sesión todavía no tenía una. Los mensajes pasan
   * por el mismo filtro de contenido y strikes.
   */
  async createSessionForStoreOrder(userId: string, orderId: string) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId, deletedAt: null },
      select: {
        id: true,
        paymentStatus: true,
        sourceSaleOfferId: true,
        productId: true,
        product: { select: { sellerId: true } },
        buyer: { select: { id: true, userId: true, deletedAt: true } },
      },
    });
    if (!order) throw new NotFoundException('Orden no encontrada');
    const access = await getStoreAccess(this.prisma, userId, order.product.sellerId);
    if (!access) throw new ForbiddenException(MSG_NOT_ORDER_STORE);
    if (order.paymentStatus === PaymentStatus.AWAITING_QR) throw new BadRequestException(MSG_ORDER_NOT_PAID);
    if (order.buyer.deletedAt) throw new BadRequestException('El comprador ya no está disponible');

    const key = { buyerId: order.buyer.id, sellerId: order.product.sellerId, productId: order.productId };
    const { session, isNew } = await this.withActiveChatRetry(async (tx) => {
      const linked = await tx.chatSession.findUnique({ where: { orderId: order.id }, include: chatParticipants });
      if (linked) return { session: linked, isNew: false };
      if (order.sourceSaleOfferId) throw new BadRequestException(MSG_ORDER_NOT_PAID);
      const existing = await findActiveChat(tx, key, chatParticipants);
      if (existing && !existing.orderId && order.paymentStatus === PaymentStatus.HELD_IN_ESCROW) {
        const claimed = await tx.chatSession.updateMany({
          where: { id: existing.id, orderId: null, stage: activeChatStage, saleOffers: { none: { status: { in: ['PENDING', 'PAYING'] } } } },
          data: { orderId: order.id },
        });
        if (claimed.count) return { session: { ...existing, orderId: order.id }, isNew: false };
      }

      const session = await tx.chatSession.create({
        include: chatParticipants,
        data: { ...key, orderId: order.id, stage: order.paymentStatus === 'DISPUTED' ? 'CERRADO_DISPUTA' : 'VENTA_CONCLUIDA' },
      });
      return { session, isNew: true };
    });
    if (isNew) {
      this.realtime?.emitToUser(order.buyer.userId, 'newChatSession', publicSession(session));
      this.realtime?.emitToStore(session.sellerId, 'newChatSession', publicSession(session));
    }
    return { ...publicSession(session), isNew, autoReply: null };
  }

  /**
   * Mensaje AUTO_REPLY con precio (y oferta), stock, tallas y medidas, y el
   * costo estimado del envío a la dirección por defecto del comprador. No
   * cuenta para messageCount ni para las métricas de los encargados.
   */
  async createAutoReply(chatSessionId: string, productId: string, buyerProfileId: string, tx: Prisma.TransactionClient = this.prisma) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: {
        seller: { select: { storeName: true, department: true, city: true, autoReplyTemplate: true } },
        offers: {
          where: { status: 'ACTIVE', OR: [{ endsAt: null }, { endsAt: { gte: new Date() } }] },
          take: 1,
        },
      },
    });
    if (!product || !(await resolveSellerTerms(tx, product.sellerId)).canSell) return null;

    let delivery: { city: string; total: string; isIntercity: boolean; estimatedDays: number; priorityTotal: string | null } | null = null;
    const address = await this.prisma.buyerAddress.findFirst({
      where: { buyerId: buyerProfileId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
    if (address && this.pricing && product.seller.department && product.seller.city) {
      try {
        const quote = await this.pricing.quote(
          { department: product.seller.department, city: product.seller.city },
          { department: address.department, city: address.city },
        );
        let priorityTotal: string | null = null;
        if (!quote.isIntercity) {
          priorityTotal = await this.pricing
            .quote(
              { department: product.seller.department, city: product.seller.city },
              { department: address.department, city: address.city },
              DeliveryType.PRIORITY,
            )
            .then((q) => q.total.toFixed(2))
            .catch(() => null); // la ciudad no tiene tarifa prioritaria
        }
        delivery = { city: address.city, total: quote.total.toFixed(2), isIntercity: quote.isIntercity, estimatedDays: quote.estimatedDays, priorityTotal };
      } catch {
        delivery = null; // sin tarifa configurada: se omite el envío
      }
    }

    const content = this.sanitizeContent(buildAutoReplyText({ product, offer: product.offers[0] ?? null, delivery }));
    return tx.message.create({
      include: messageParticipants,
      data: { chatSessionId, senderId: null, kind: MessageKind.AUTO_REPLY, content },
    });
  }

  /** Vincula una orden directa al chat activo si todavía está libre. */
  async linkOrderToSession(buyerId: string, sellerId: string, productId: string, orderId: string) {
    const session = await this.getOrCreateSession(buyerId, sellerId, productId);
    if (session.orderId) return session;
    const linked = await this.prisma.chatSession.updateMany({
      where: { id: session.id, orderId: null, stage: activeChatStage, saleOffers: { none: { status: { in: ['PENDING', 'PAYING'] } } } },
      data: { orderId },
    });
    return linked.count ? { ...session, orderId } : session;
  }

  /**
   * Guarda un mensaje, aplica el filtro de contenido y devuelve tanto el
   * mensaje guardado como el id del usuario destinatario (para poder
   * notificarlo si no está conectado).
   */
  saveMessage(chatSessionId: string, senderId: string, rawContent: string, location?: MessageLocation, fromLiveClaim = false) {
    return this.persistMessage(chatSessionId, senderId, rawContent, { location, fromLiveClaim });
  }

  sendPaymentQr(chatSessionId: string, senderId: string) {
    return this.persistMessage(chatSessionId, senderId, PAYMENT_QR_CONTENT, { paymentQr: true });
  }

  sendPaymentProof(chatSessionId: string, senderId: string, imageUrl: string) {
    return this.persistMessage(chatSessionId, senderId, PAYMENT_PROOF_CONTENT, { paymentProof: { imageUrl } });
  }

  async checkMessageAccess(chatSessionId: string, senderId: string, paymentQr?: boolean, paymentProof?: { imageUrl: string }) {
    const session = await this.prisma.chatSession.findUnique({
      where: { id: chatSessionId },
      include: { buyer: true, seller: true },
    });
    if (!session) throw new NotFoundException('Sesión de chat no encontrada');
    const participant = await this.resolveParticipant(session, senderId);
    if (paymentProof && participant !== 'BUYER') throw new ForbiddenException('Solo el comprador puede enviar el comprobante');
    if (!participant) {
      throw new BadRequestException('No tienes acceso a esta sesión');
    }
    if (paymentQr && participant === 'BUYER') throw new ForbiddenException('Solo la tienda puede enviar su QR de cobro');

    const recipientIds = participant === 'BUYER'
      ? [session.seller.userId, ...(session.assignedStaffId ? [session.assignedStaffId] : [])]
      : [session.buyer.userId];
    await assertChatNotBlocked(this.prisma, senderId, recipientIds);

    if (paymentProof && !isChatUpload(paymentProof.imageUrl)) {
      throw new BadRequestException('La imagen del comprobante no es válida');
    }

    const qrMeta = paymentQr ? currentPaymentQr(session.seller, new Date()) : null;
    if (paymentQr && !qrMeta) {
      if (!session.seller.paymentQrUrl || !session.seller.paymentQrExpiresAt) {
        throw new ConflictException('Primero sube tu QR de cobro');
      }
      throw new ConflictException('Tu QR de cobro venció, sube uno nuevo');
    }

    if (participant !== 'BUYER') {
      const paidOrder = session.orderId && await this.prisma.orderTicket.findFirst({
        where: {
          id: session.orderId, deletedAt: null, buyerId: session.buyerId,
          product: { sellerId: session.sellerId },
          paymentStatus: { in: ['HELD_IN_ESCROW', 'PROCESSING_PAYOUT', 'DISPUTED', 'RELEASED_TO_SELLER'] },
        },
        select: { id: true },
      });
      if (!paidOrder) await assertStoreActive(this.prisma, session.sellerId);
    }

    return { session, participant, qrMeta };
  }

  saveVideo(chatSessionId: string, senderId: string, video: VideoMeta) {
    return this.persistMessage(chatSessionId, senderId, 'Video: ' + video.url, { video });
  }

  private async persistMessage(
    chatSessionId: string,
    senderId: string,
    rawContent: string,
    { location, fromLiveClaim, paymentQr, paymentProof, video }: {
      video?: VideoMeta;
      location?: MessageLocation;
      fromLiveClaim?: boolean;
      paymentQr?: boolean;
      paymentProof?: { imageUrl: string };
    },
  ) {
    const { session, participant, qrMeta } = await this.checkMessageAccess(chatSessionId, senderId, paymentQr, paymentProof);
    const content = this.sanitizeContent(rawContent) || (location ? 'Ubicación compartida' : '');
    if (!content) {
      throw new BadRequestException('El mensaje no puede estar vacío');
    }

    const finalContent = video ? rawContent : paymentQr || paymentProof ? content : this.filterContent(content);
    const isFlagged = !video && finalContent !== content;

    const now = new Date();
    const kind: MessageKind =
      paymentProof ? MessageKind.PAYMENT_PROOF :
      qrMeta ? MessageKind.PAYMENT_QR : location ? MessageKind.LOCATION : participant === 'BUYER' ? MessageKind.BUYER : participant === 'STAFF' ? MessageKind.STAFF : MessageKind.SELLER;

    // Métricas: una respuesta de la tienda que atiende una cola del comprador
    // registra su tiempo de respuesta (desde el primer mensaje sin responder).
    const isStoreReply = participant !== 'BUYER';
    const responseTimeSec =
      isStoreReply && session.firstUnansweredAt
        ? Math.max(0, Math.round((now.getTime() - session.firstUnansweredAt.getTime()) / 1000))
        : null;

    // Todo lo que muta datos (strike, baneo, mensaje, contador, métricas) va
    // en una sola transacción.
    const { message, sanction, automaticPaymentQr } = await this.prisma.$transaction(async (tx) => {
      let sanction: { status: 'BANNED' | 'SUSPENDED'; suspendedUntil: Date | null } | undefined;

      if (video) {
        const claimed = await tx.chatVideo.updateMany({
          where: { id: video.videoId, userId: senderId, sessionId: chatSessionId, deletedAt: null, status: { in: ['UPLOADING', 'PROCESSING'] } },
          data: { status: 'READY' },
        });
        if (!claimed.count) throw new VideoAlreadyHandled();
      }

      // Si detectamos infracciones, penalizamos al remitente
      if (isFlagged) {
        const user = await tx.user.update({
          where: { id: senderId },
          data: { strikes: { increment: 1 } },
        });

        if (user.strikes >= 5 && user.status !== 'BANNED') {
          sanction = { status: 'BANNED', suspendedUntil: null };
        } else if (user.strikes === 3 && user.status === 'ACTIVE') {
          sanction = { status: 'SUSPENDED', suspendedUntil: new Date(now.getTime() + 7 * 86_400_000) };
        }
        if (sanction) await tx.user.update({ where: { id: senderId }, data: sanction });
      }

      const createdMessage = await tx.message.create({
        include: messageParticipants,
        data: {
          chatSessionId,
          senderId,
          kind,
          content: finalContent,
          flaggedByFilter: isFlagged,
          ...(video ? { meta: video } : paymentProof ? { meta: paymentProof } : qrMeta ? { meta: qrMeta } : {}),
          ...(location ? { meta: { lat: location.lat, lng: location.lng, label: location.label && this.sanitizeContent(location.label) ? finalContent : null } } : {}),
          responseTimeSec,
        },
      });

      const updatedSession = await tx.chatSession.update({
        where: { id: chatSessionId },
        data: {
          messageCount: { increment: 1 },
          ...(participant === 'BUYER'
            ? { sellerArchivedAt: null, lastBuyerMessageAt: now, buyerLastReadAt: now, ...(session.firstUnansweredAt ? {} : { firstUnansweredAt: now }) }
            : { buyerArchivedAt: null, firstUnansweredAt: null, storeLastReadAt: now }),
          ...(participant === 'STAFF' && !session.assignedStaffId ? { assignedStaffId: senderId } : {}),
        },
      });

      if (updatedSession?.stage === 'CONSULTA_NUEVA' && participant !== 'BUYER') {
        await tx.chatSession.updateMany({ where: { id: chatSessionId, stage: 'CONSULTA_NUEVA' }, data: { stage: 'POR_CONCRETAR' } });
      }

      if (isStoreReply) {
        const bucket = hourBucket(now);
        await tx.staffResponseStat.upsert({
          where: { staffUserId_hourBucket: { staffUserId: senderId, hourBucket: bucket } },
          create: {
            staffUserId: senderId,
            sellerId: session.sellerId,
            hourBucket: bucket,
            replies: 1,
            answeredChats: responseTimeSec !== null ? 1 : 0,
            totalResponseSec: responseTimeSec ?? 0,
          },
          update: {
            replies: { increment: 1 },
            ...(responseTimeSec !== null
              ? { answeredChats: { increment: 1 }, totalResponseSec: { increment: responseTimeSec } }
              : {}),
          },
        });
      }

      // El update del chat serializa los envíos simultáneos que reclaman el QR.
      const automaticPaymentQr = fromLiveClaim && kind === MessageKind.BUYER
        ? await this.createAutomaticPaymentQr(tx, chatSessionId, session.sellerId)
        : null;
      return { message: createdMessage, sanction, automaticPaymentQr };
    });

    const recipientUserId = participant === 'BUYER' ? session.seller.userId : session.buyer.userId;

    if (sanction) {
      const duration = sanction.suspendedUntil ? ' hasta ' + sanction.suspendedUntil.toISOString() : ' de forma permanente';
      await this.cache?.del(`user_session_${senderId}`).catch((error) => this.logger.warn('No se pudo invalidar la sesión sancionada', error));
      await this.notifications?.createNotification(senderId, 'Cuenta restringida', 'Tu cuenta fue restringida' + duration + ' por compartir datos de contacto en el chat.', 'CHAT')
        .catch((error) => this.logger.warn('No se pudo notificar la sanción del chat', error));
    }
    return {
      message: { ...message, showDisclaimer: isFlagged },
      recipientUserId,
      senderWasBanned: !!sanction,
      sellerId: session.sellerId,
      participant,
      automaticPaymentQr: automaticPaymentQr
        ? { message: { ...automaticPaymentQr, showDisclaimer: false }, recipientUserId: session.buyer.userId }
        : null,
    };
  }

  private async createAutomaticPaymentQr(tx: Prisma.TransactionClient, chatSessionId: string, sellerId: string) {
    const store = await tx.sellerProfile.findUnique({
      where: { id: sellerId },
      select: { paymentQrUrl: true, paymentQrExpiresAt: true },
    });
    const now = new Date();
    const meta = store && currentPaymentQr(store, now);
    if (!meta) return null;
    const recent = await tx.message.findFirst({
      where: {
        chatSessionId,
        kind: MessageKind.PAYMENT_QR,
        senderId: null,
        createdAt: { gt: new Date(now.getTime() - AUTO_PAYMENT_QR_INTERVAL_MS) },
      },
      select: { id: true },
    });
    if (recent) return null;

    await tx.chatSession.update({ where: { id: chatSessionId }, data: { buyerArchivedAt: null, messageCount: { increment: 1 } } });
    await tx.chatSession.updateMany({
      where: { id: chatSessionId, stage: ChatStage.CONSULTA_NUEVA },
      data: { stage: ChatStage.POR_CONCRETAR },
    });
    return tx.message.create({
      include: messageParticipants,
      data: { chatSessionId, senderId: null, kind: MessageKind.PAYMENT_QR, content: PAYMENT_QR_CONTENT, meta, createdAt: now },
    });
  }

  async markPaid(chatSessionId: string, userId: string) {
    const session = await this.getSessionForUser(chatSessionId, userId);
    if (session.buyer.userId === userId) throw new ForbiddenException('Solo la tienda puede marcar el pedido como pagado');

    const message = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.chatSession.updateMany({
        where: { id: chatSessionId, stage: activeChatStage },
        data: { buyerArchivedAt: null, stage: ChatStage.VENTA_CONCLUIDA, messageCount: { increment: 1 } },
      });
      if (!updated.count) {
        const current = await tx.chatSession.findUnique({ where: { id: chatSessionId }, select: { stage: true } });
        if (current?.stage === ChatStage.CERRADO_DISPUTA) {
          throw new ConflictException('No puedes marcar como pagado un chat cerrado por disputa');
        }
        return null;
      }
      return tx.message.create({
        include: messageParticipants,
        data: { chatSessionId, kind: MessageKind.SYSTEM, content: 'La tienda marcó este pedido como pagado. Ya puedes dejar tu reseña.', meta:{type:'review_request'} },
      });
    });

    if (message) {
      this.realtime?.emitToRoom(chatSessionId, 'newMessage', message);
      this.realtime?.emitToUser(session.buyer.userId, 'inboxMessage', message);
      this.realtime?.emitToStore(session.sellerId, 'storeMessage', message);
      await this.notifications?.createNotification(session.buyer.userId,'Compra realizada',
        `Compraste ${session.product.title} en ${session.seller.storeName}.`,'CHAT','/chat/'+chatSessionId)
        .catch(error=>this.logger.error('No se pudo avisar de la compra',error));
    }
    return this.getSessionDetail(chatSessionId, userId);
  }

  async getMessages(chatSessionId: string, limit = 50, before?: Date) {
    const take = Math.min(Math.max(limit || 50, 1), 100);
    const messages = await this.prisma.message.findMany({
      include: messageParticipants,
      where: {
        chatSessionId,
        ...(before ? { createdAt: { lt: before } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
    const ids = messages.flatMap((message) => {
      const meta = message.meta;
      return message.kind === 'SALE_OFFER' && meta && typeof meta === 'object' && 'offerId' in meta && typeof meta.offerId === 'string'
        ? [meta.offerId] : [];
    });
    const offers = ids.length ? await this.prisma.saleOffer.findMany({
      where: { id: { in: ids }, chatSessionId }, include: saleOfferInclude,
    }) : [];
    const byId = new Map(offers.map((offer) => [offer.id, saleOfferView(offer)]));
    return messages.reverse().map((message) => {
      const meta = message.meta;
      const offer = message.kind === 'SALE_OFFER' && meta && typeof meta === 'object' && 'offerId' in meta
        ? byId.get(String(meta.offerId)) : undefined;
      return offer ? { ...message, offer } : message;
    });
  }

  /**
   * Filtro de participación: como comprador, como tienda (dueño o encargado
   * activo: ven todas las conversaciones de la tienda) o ambos.
   */
  private async participantFilter(userId: string, role?: ChatRole): Promise<Prisma.ChatSessionWhereInput> {
    const store = role === 'buyer' ? null : await findStoreForUser(this.prisma, userId);
    const asStore: Prisma.ChatSessionWhereInput = store ? { sellerId: store.sellerId } : { seller: { userId } };
    const visibleUser = { blocksReceived: { none: { blockerId: userId } } };
    const asBuyer: Prisma.ChatSessionWhereInput = {
      buyer: { userId },
      seller: { user: visibleUser },
      OR: [{ assignedStaffId: null }, { assignedStaff: visibleUser }],
    };
    const asVisibleStore: Prisma.ChatSessionWhereInput = {
      ...asStore,
      buyer: { user: visibleUser },
    };
    if (role === 'buyer') return asBuyer;
    if (role === 'seller') return asVisibleStore;
    return { OR: [asBuyer, asVisibleStore] };
  }

  async setArchived(id: string, userId: string, archived: boolean) {
    const session = await this.getSessionForUser(id, userId);
    const at = archived ? new Date() : null;
    // Igual que al marcar como leído, conservar updatedAt y el orden de ambas bandejas.
    const column = Prisma.raw(session.buyer.userId === userId ? '"buyerArchivedAt"' : '"sellerArchivedAt"');
    await this.prisma.$executeRaw`UPDATE "ChatSession" SET ${column} = ${at} WHERE "id" = ${id}`;
    return { archived };
  }

  async getUserSessions(userId: string, filters: { stage?: ChatStage; role?: ChatRole; archived?: 'true' | 'false' } = {}) {
    const archive = filters.archived === 'true' ? { not: null } : null;
    const sessions = await this.prisma.chatSession.findMany({
      omit: { buyerArchivedAt: false, sellerArchivedAt: false },
      where: {
        ...(await this.participantFilter(userId, filters.role)),
        ...(filters.archived === undefined ? {} : { AND: [{ OR: [
          { buyer: { userId }, buyerArchivedAt: archive },
          { buyer: { userId: { not: userId } }, sellerArchivedAt: archive },
        ] }] }),
        ...(filters.stage ? { stage: filters.stage } : {}),
      },
      include: {
        product: { select: { id: true, title: true, imageUrls: true, audience: true } },
        buyer: { select: { userId: true, user: { select: { email: true, displayName: true, profilePictureUrl: true } } } },
        seller: { select: { id: true, userId: true, storeName: true, logoUrl: true } },
        assignedStaff: { select: { id: true, email: true, displayName: true } },
        saleOffers: activeSaleOffer(),
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { content: true, kind: true, createdAt: true, senderId: true, meta: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    if (!sessions.length) return [];

    const asBuyer = sessions.filter((s) => s.buyer.userId === userId);
    const asStore = sessions.filter((s) => s.buyer.userId !== userId);
    const unread = await this.countUnread(asBuyer.map((s) => s.id), asStore.map((s) => s.id));

    return sessions.map(({ messages, buyer, assignedStaff, saleOffers, buyerArchivedAt, sellerArchivedAt, ...s }) => ({
      archived: !!(buyer.userId === userId ? buyerArchivedAt : sellerArchivedAt),
      ...s,
      buyer: {
        userId: buyer.userId,
        user: { displayName: resolveDisplayName(buyer.user), profilePictureUrl: buyer.user.profilePictureUrl },
      },
      assignedStaff: assignedStaff && buyer.userId !== userId
        ? { id: assignedStaff.id, email: assignedStaff.email, displayName: resolveDisplayName(assignedStaff) }
        : null,
      ...(saleOffers?.[0] ? { activeOffer: saleOfferView(saleOffers[0]) } : {}),
      lastMessage: messages[0] ?? null,
      unreadCount: unread.get(s.id) ?? 0,
      myRole: buyer.userId === userId ? 'buyer' : 'seller',
    }));
  }

  /**
   * No leídos por sesión. Como comprador cuentan los mensajes de la tienda
   * posteriores a buyerLastReadAt; como tienda, los del comprador posteriores
   * a storeLastReadAt. Dos consultas agregadas (sin N+1).
   */
  private async countUnread(buyerSessionIds: string[], storeSessionIds: string[]): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    const run = async (ids: string[], kinds: MessageKind[], readColumn: 'buyerLastReadAt' | 'storeLastReadAt') => {
      if (!ids.length) return;
      const col = Prisma.raw(`s."${readColumn}"`);
      const senderComparison = Prisma.raw(readColumn === 'buyerLastReadAt' ? '<>' : '=');
      const rows = await this.prisma.$queryRaw<{ id: string; count: bigint | number }[]>`
        SELECT m."chatSessionId" AS id, COUNT(*) AS count
        FROM "Message" m
        JOIN "ChatSession" s ON s."id" = m."chatSessionId"
        JOIN "BuyerProfile" b ON b."id" = s."buyerId"
        WHERE m."chatSessionId" IN (${Prisma.join(ids)})
          AND (m."kind"::text IN (${Prisma.join(kinds)})
            OR (m."kind" = 'LOCATION' AND m."senderId" ${senderComparison} b."userId"))
          AND m."createdAt" > COALESCE(${col}, to_timestamp(0))
        GROUP BY m."chatSessionId"`;
      for (const r of rows ?? []) result.set(r.id, Number(r.count));
    };
    await run(buyerSessionIds, UNREAD_FOR_BUYER, 'buyerLastReadAt');
    await run(storeSessionIds, UNREAD_FOR_STORE, 'storeLastReadAt');
    return result;
  }

  /** Total de no leídos del usuario (badge global). */
  async getUnreadSummary(userId: string, role?: ChatRole) {
    const sessions = await this.prisma.chatSession.findMany({
      where: await this.participantFilter(userId, role),
      select: { id: true, buyer: { select: { userId: true } } },
    });
    const unread = await this.countUnread(
      sessions.filter((s) => s.buyer.userId === userId).map((s) => s.id),
      sessions.filter((s) => s.buyer.userId !== userId).map((s) => s.id),
    );
    let messages = 0;
    for (const n of unread.values()) messages += n;
    return { conversations: [...unread.values()].filter((n) => n > 0).length, messages };
  }

  /**
   * Marca la conversación como leída para el lado del usuario: el comprador
   * (buyerLastReadAt) o la tienda — dueño o encargado comparten storeLastReadAt.
   */
  async markAsRead(chatSessionId: string, userId: string) {
    const session = await this.getSessionForUser(chatSessionId, userId);
    const participant = await this.resolveParticipant(session, userId);
    const now = new Date();
    // SQL directo: un update de Prisma tocaría updatedAt y movería la
    // conversación al inicio de la bandeja (se ordena por actividad).
    const col = Prisma.raw(participant === 'BUYER' ? '"buyerLastReadAt"' : '"storeLastReadAt"');
    await this.prisma.$executeRaw`UPDATE "ChatSession" SET ${col} = ${now} WHERE "id" = ${chatSessionId}`;
    return { chatSessionId, readAt: now, unreadCount: 0 };
  }

  /**
   * Cantidad de sesiones por etapa. Siempre devuelve las 4 etapas (0 si no hay).
   */
  async getUserSessionCounts(userId: string, role?: ChatRole) {
    const groups = await this.prisma.chatSession.groupBy({
      by: ['stage'],
      where: await this.participantFilter(userId, role),
      _count: { _all: true },
    });

    const counts = Object.values(ChatStage).reduce(
      (acc, stage) => ({ ...acc, [stage]: 0 }),
      {} as Record<ChatStage, number>,
    );
    for (const g of groups) {
      counts[g.stage] = g._count._all;
    }
    return counts;
  }

  /** Cierra el chat que corresponde a un pago con entrega logística. */
  async markSaleConcluded(buyerId: string, sellerId: string, productId: string, orderId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const session = await findActiveChat(tx, { buyerId, sellerId, productId });
      if (!session || (session.orderId && session.orderId !== orderId)) return { count: 0 };
      return tx.chatSession.updateMany({
        where: {
          id: session.id,
          stage: activeChatStage,
          orderId: session.orderId ?? null,
          saleOffers: { none: { status: { in: ['PENDING', 'PAYING'] } } },
        },
        data: { stage: ChatStage.VENTA_CONCLUIDA },
      });
    });
  }

  /**
   * Verifica que el usuario pertenezca a la sesión (comprador, dueño o encargado) sin
   * traer el historial de mensajes. Pensado para chequeos de acceso puros
   * (p. ej. antes de unirse a la room del gateway).
   */
  async getSessionForUser(chatSessionId: string, userId: string) {
    const session = await this.prisma.chatSession.findUnique({
      where: { id: chatSessionId },
      omit: { buyerArchivedAt: false, sellerArchivedAt: false },
      include: { seller: true, buyer: chatParticipants.buyer, product:{select:{title:true}}, review:{select:{id:true}} },
    });

    if (!session) throw new NotFoundException('Sesión no encontrada');
    if (!(await this.resolveParticipant(session, userId))) {
      throw new BadRequestException('No tienes acceso a esta sesión');
    }

    return session;
  }

  async getSessionDetail(chatSessionId: string, userId: string) {
    const session = await this.getSessionForUser(chatSessionId, userId);
    const active = activeSaleOffer();
    const offer = await this.prisma.saleOffer.findFirst({ include: active.include, orderBy: active.orderBy, where: { ...active.where, chatSessionId } });
    const { buyer, seller, product, review, buyerArchivedAt, sellerArchivedAt, ...details } = session;
    return {
      ...details,
      canReview:buyer.userId===userId && session.stage===ChatStage.VENTA_CONCLUIDA && !review && !session.orderId,
      reviewId:review?.id??null,
      archived: !!(buyer.userId === userId ? buyerArchivedAt : sellerArchivedAt),
      buyer: { userId: buyer.userId, user: buyer.user },
      seller: { userId: seller.userId, storeName: seller.storeName, logoUrl: seller.logoUrl },
      ...(offer ? { activeOffer: saleOfferView(offer) } : {}),
    };
  }

  async getSessionMessages(chatSessionId: string, userId: string, limit?: number, before?: Date) {
    await this.getSessionForUser(chatSessionId, userId);
    return this.getMessages(chatSessionId, limit, before);
  }
}
