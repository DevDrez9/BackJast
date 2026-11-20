import { Injectable, NotFoundException, BadRequestException, ForbiddenException, Logger, Optional } from '@nestjs/common';
import { ChatStage, DeliveryType, MessageKind, PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ChatRole } from './dto/list-chat-sessions.dto';
import { findStoreForUser, getStoreAccess } from '../common/utils/store-access.util';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { DeliveryPricingService } from '../delivery/delivery-pricing.service';
import { buildAutoReplyText } from './auto-reply';
import { resolveDisplayName } from '../users/display-name.util';

/** Tipos de mensaje que cuentan como "no leído" para cada lado. */
const UNREAD_FOR_BUYER: MessageKind[] = [MessageKind.SELLER, MessageKind.STAFF, MessageKind.AUTO_REPLY, MessageKind.SYSTEM];
const UNREAD_FOR_STORE: MessageKind[] = [MessageKind.BUYER];

export const MSG_NOT_ORDER_STORE = 'Solo la tienda de la orden (dueño o encargado) puede iniciar este chat';
export const MSG_ORDER_NOT_PAID = 'La orden todavía no fue pagada';

/** Rol de quien participa en una conversación. */
export type ChatParticipant = 'BUYER' | 'SELLER' | 'STAFF';

/** Inicio de la hora (UTC) para el rollup de métricas por hora. */
export function hourBucket(date: Date): Date {
  const d = new Date(date);
  d.setUTCMinutes(0, 0, 0);
  return d;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly pricing?: DeliveryPricingService,
    @Optional() private readonly realtime?: RealtimeHub,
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

  // Diccionario de palabras a números
  private readonly numberDictionary: Record<string, string> = {
    cero: '0', zero: '0',
    uno: '1', un: '1', una: '1',
    dos: '2',
    tres: '3',
    cuatro: '4',
    cinco: '5',
    seis: '6',
    siete: '7',
    ocho: '8',
    nueve: '9',
    diez: '10',
    veinte: '20',
    treinta: '30',
    cuarenta: '40',
    cincuenta: '50',
    sesenta: '60',
    setenta: '70',
    ochenta: '80',
    noventa: '90',
  };

  private readonly bannedWords = ['mierda', 'puta', 'carajo', 'imbecil', 'estupido'];

  /**
   * Quita acentos/diacríticos para que el filtro no se pueda evadir con "múdate" vs "mudate", etc.
   */
  private stripAccents(text: string): string {
    return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  /**
   * Filtro de Contenido: Detecta si un mensaje contiene 8 o más números,
   * enlaces web/redes sociales, o palabras prohibidas.
   *
   * Además del texto tal cual, revisa una versión "colapsada" (sin espacios ni
   * separadores) para atrapar evasiones típicas como "w a . m e", "wa-me",
   * "p.u.t.a", etc. Sigue siendo un filtro de primera línea, no una solución
   * definitiva: cualquier lista de palabras/patrones es evadible con suficiente
   * esfuerzo.
   */
  isMessageFlagged(content: string): boolean {
    const lower = this.stripAccents(content.toLowerCase());
    const collapsed = lower.replace(/[^a-z0-9]/g, '');

    // 1. Detectar palabras prohibidas (normal y sin separadores/acentos)
    for (const word of this.bannedWords) {
      if (lower.includes(word) || collapsed.includes(word)) {
        return true;
      }
    }

    // 2. Detectar enlaces (HTTP, WWW, dominios conocidos, wa.me) y variantes evasivas
    const linkRegex = /(https?:\/\/[^\s]+)|(www\.[^\s]+)|([a-zA-Z0-9-]+\.(com|net|org|bo|info|biz))|(wa\.me\/\d+)/gi;
    if (linkRegex.test(lower)) {
      return true;
    }
    // Dominios/enlaces de WhatsApp escritos con separadores insertados para evadir el regex de arriba
    if (/wa\W*me/i.test(lower) || /wame\d*/.test(collapsed)) {
      return true;
    }
    // Nota: "bo" se deja fuera de esta variante sin punto porque es una
    // terminación común de palabras en español ("robo", "lobo", "cabo",
    // "rabo"...) y generaría demasiados falsos positivos; sí se detecta
    // cuando viene con punto explícito en el regex de arriba (".bo").
    if (/[a-z0-9]{2,}(com|net|org|info|biz)\b/.test(collapsed)) {
      return true;
    }

    // 3. Reemplazar palabras por dígitos (sobre el texto ya sin acentos, con espacios intactos)
    let numeric = lower;
    for (const [word, digit] of Object.entries(this.numberDictionary)) {
      // Utilizamos \b para asegurar que reemplazamos palabras completas
      const regex = new RegExp(`\\b${word}\\b`, 'g');
      numeric = numeric.replace(regex, digit);
    }

    // Contamos dígitos tanto en la versión normal (números escritos con espacios)
    // como en la colapsada (números separados con puntos/guiones para evadir el conteo)
    const digitsSpaced = numeric.match(/\d/g);
    const digitsCollapsed = collapsed.match(/\d/g);
    const count = Math.max(digitsSpaced ? digitsSpaced.length : 0, digitsCollapsed ? digitsCollapsed.length : 0);

    return count >= 8;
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

  /**
   * Obtiene (o crea de forma atómica) la sesión de chat para un
   * comprador+vendedor+producto. Usa upsert para que dos solicitudes
   * concurrentes no choquen contra la restricción única
   * (buyerId, sellerId, productId).
   */
  async getOrCreateSession(buyerId: string, sellerId: string, productId: string) {
    return this.prisma.chatSession.upsert({
      where: {
        buyerId_sellerId_productId: {
          buyerId, sellerId, productId,
        },
      },
      update: {},
      create: {
        buyerId,
        sellerId,
        productId,
      },
    });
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
    const existing = await this.prisma.chatSession.findUnique({ where: { buyerId_sellerId_productId: key } });
    if (existing) return { ...existing, isNew: false, autoReply: null };

    let session;
    try {
      session = await this.prisma.chatSession.create({ data: key });
    } catch (error: any) {
      // Dos solicitudes simultáneas: la otra ya la creó
      if (error.code === 'P2002') {
        const again = await this.prisma.chatSession.findUnique({ where: { buyerId_sellerId_productId: key } });
        return { ...again!, isNew: false, autoReply: null };
      }
      throw error;
    }

    // Respuesta automática con los detalles del producto (solo en sesiones nuevas)
    let autoReply: Awaited<ReturnType<ChatService['createAutoReply']>> = null;
    if (product.seller.autoReplyEnabled) {
      try {
        autoReply = await this.createAutoReply(session.id, product.id, buyerProfile.id);
      } catch (err) {
        this.logger.error(`No se pudo generar la respuesta automática de la sesión ${session.id}`, err as any);
      }
    }
    return { ...session, isNew: true, autoReply };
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
    const existing =
      (await this.prisma.chatSession.findUnique({ where: { orderId: order.id } })) ??
      (await this.prisma.chatSession.findUnique({ where: { buyerId_sellerId_productId: key } }));
    if (existing) {
      if (!existing.orderId) {
        await this.prisma.chatSession
          .updateMany({ where: { id: existing.id, orderId: null }, data: { orderId: order.id } })
          .catch(() => undefined); // la orden ya está vinculada a otra sesión: se deja como estaba
      }
      const fresh = await this.prisma.chatSession.findUnique({ where: { id: existing.id } });
      return { ...(fresh ?? existing), isNew: false, autoReply: null };
    }

    let session;
    try {
      session = await this.prisma.chatSession.create({
        data: { ...key, orderId: order.id, stage: ChatStage.VENTA_CONCLUIDA },
      });
    } catch (error: any) {
      if (error.code === 'P2002') {
        const again = await this.prisma.chatSession.findUnique({ where: { buyerId_sellerId_productId: key } });
        return { ...again!, isNew: false, autoReply: null };
      }
      throw error;
    }
    // El comprador (y el resto de la tienda) ven la conversación nueva sin refrescar
    this.realtime?.emitToUser(order.buyer.userId, 'newChatSession', session);
    this.realtime?.emitToStore(session.sellerId, 'newChatSession', session);
    return { ...session, isNew: true, autoReply: null };
  }

  /**
   * Mensaje AUTO_REPLY con precio (y oferta), stock, tallas y medidas, y el
   * costo estimado del envío a la dirección por defecto del comprador. No
   * cuenta para messageCount ni para las métricas de los encargados.
   */
  async createAutoReply(chatSessionId: string, productId: string, buyerProfileId: string) {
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
    if (!product) return null;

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
    return this.prisma.message.create({
      data: { chatSessionId, senderId: null, kind: MessageKind.AUTO_REPLY, content },
    });
  }

  /**
   * Vincula una sesión de chat existente (o la crea) a una orden concreta.
   * Nota: el schema modela una sesión de chat por (comprador, vendedor,
   * producto) y permite un único orderId por sesión. Si ese mismo trío ya
   * había concretado una compra anterior, la sesión conserva el enlace a la
   * primera orden y no se sobreescribe, para no perder la trazabilidad de esa
   * orden. Si esto es un problema en la práctica (recompras frecuentes),
   * requeriría un cambio de modelo (p. ej. permitir varias ChatSession por
   * trío, o mover el enlace a nivel de Message).
   */
  async linkOrderToSession(buyerId: string, sellerId: string, productId: string, orderId: string) {
    const session = await this.getOrCreateSession(buyerId, sellerId, productId);
    if (session.orderId) {
      return session;
    }
    return this.prisma.chatSession.update({
      where: { id: session.id },
      data: { orderId },
    });
  }

  /**
   * Guarda un mensaje, aplica el filtro de contenido y devuelve tanto el
   * mensaje guardado como el id del usuario destinatario (para poder
   * notificarlo si no está conectado).
   */
  async saveMessage(chatSessionId: string, senderId: string, rawContent: string) {
    const session = await this.prisma.chatSession.findUnique({
      where: { id: chatSessionId },
      include: { buyer: true, seller: true },
    });
    if (!session) throw new NotFoundException('Sesión de chat no encontrada');
    const participant = await this.resolveParticipant(session, senderId);
    if (!participant) {
      throw new BadRequestException('No tienes acceso a esta sesión');
    }

    const content = this.sanitizeContent(rawContent);
    if (!content) {
      throw new BadRequestException('El mensaje no puede estar vacío');
    }

    // Aplicar el filtro de contenido
    const isFlagged = this.isMessageFlagged(content);
    const finalContent = isFlagged
      ? '[MENSAJE OCULTO: Infracción de políticas de seguridad detectada]'
      : content;

    // Actualizar contador de mensajes y evaluar estado
    const newMessageCount = session.messageCount + 1;
    const newStage = newMessageCount >= 5 && session.stage === 'CONSULTA_NUEVA' ? 'POR_CONCRETAR' : session.stage;

    const now = new Date();
    const kind: MessageKind =
      participant === 'BUYER' ? MessageKind.BUYER : participant === 'STAFF' ? MessageKind.STAFF : MessageKind.SELLER;

    // Métricas: una respuesta de la tienda que atiende una cola del comprador
    // registra su tiempo de respuesta (desde el primer mensaje sin responder).
    const isStoreReply = participant !== 'BUYER';
    const responseTimeSec =
      isStoreReply && session.firstUnansweredAt
        ? Math.max(0, Math.round((now.getTime() - session.firstUnansweredAt.getTime()) / 1000))
        : null;

    // Todo lo que muta datos (strike, baneo, mensaje, contador, métricas) va
    // en una sola transacción.
    const { message, senderWasBanned } = await this.prisma.$transaction(async (tx) => {
      let banned = false;

      // Si detectamos infracciones, penalizamos al remitente
      if (isFlagged) {
        const user = await tx.user.update({
          where: { id: senderId },
          data: { strikes: { increment: 1 } },
        });

        // Si llega a 3 strikes, banear usuario
        if (user.strikes >= 3 && user.status !== 'BANNED') {
          await tx.user.update({
            where: { id: senderId },
            data: { status: 'BANNED' },
          });
          banned = true;
          // El gateway desconecta los sockets activos cuando `senderWasBanned` es true.
        }
      }

      const createdMessage = await tx.message.create({
        data: {
          chatSessionId,
          senderId,
          kind,
          content: finalContent,
          flaggedByFilter: isFlagged,
          responseTimeSec,
        },
      });

      await tx.chatSession.update({
        where: { id: chatSessionId },
        data: {
          messageCount: newMessageCount,
          stage: newStage,
          ...(participant === 'BUYER'
            ? { lastBuyerMessageAt: now, buyerLastReadAt: now, ...(session.firstUnansweredAt ? {} : { firstUnansweredAt: now }) }
            : { firstUnansweredAt: null, storeLastReadAt: now }),
          ...(participant === 'STAFF' && !session.assignedStaffId ? { assignedStaffId: senderId } : {}),
        },
      });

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

      return { message: createdMessage, senderWasBanned: banned };
    });

    const recipientUserId = participant === 'BUYER' ? session.seller.userId : session.buyer.userId;

    return { message, recipientUserId, senderWasBanned, sellerId: session.sellerId, participant };
  }

  async getMessages(chatSessionId: string, limit = 50, before?: Date) {
    const take = Math.min(Math.max(limit || 50, 1), 100);
    const messages = await this.prisma.message.findMany({
      where: {
        chatSessionId,
        ...(before ? { createdAt: { lt: before } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return messages.reverse(); // devolver en orden cronológico ascendente
  }

  /**
   * Filtro de participación: como comprador, como tienda (dueño o encargado
   * activo: ven todas las conversaciones de la tienda) o ambos.
   */
  private async participantFilter(userId: string, role?: ChatRole): Promise<Prisma.ChatSessionWhereInput> {
    const store = role === 'buyer' ? null : await findStoreForUser(this.prisma, userId);
    const asStore: Prisma.ChatSessionWhereInput = store ? { sellerId: store.sellerId } : { seller: { userId } };
    if (role === 'buyer') return { buyer: { userId } };
    if (role === 'seller') return asStore;
    return { OR: [{ buyer: { userId } }, asStore] };
  }

  async getUserSessions(userId: string, filters: { stage?: ChatStage; role?: ChatRole } = {}) {
    const sessions = await this.prisma.chatSession.findMany({
      where: {
        ...(await this.participantFilter(userId, filters.role)),
        ...(filters.stage ? { stage: filters.stage } : {}),
      },
      include: {
        product: { select: { id: true, title: true, imageUrls: true } },
        buyer: { select: { userId: true, user: { select: { email: true, displayName: true, profilePictureUrl: true } } } },
        seller: { select: { id: true, storeName: true, logoUrl: true } },
        assignedStaff: { select: { id: true, email: true, displayName: true } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { content: true, kind: true, createdAt: true, senderId: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    if (!sessions.length) return [];

    const asBuyer = sessions.filter((s) => s.buyer.userId === userId);
    const asStore = sessions.filter((s) => s.buyer.userId !== userId);
    const unread = await this.countUnread(asBuyer.map((s) => s.id), asStore.map((s) => s.id));

    return sessions.map(({ messages, buyer, assignedStaff, ...s }) => ({
      ...s,
      buyer: {
        user: { displayName: resolveDisplayName(buyer.user), profilePictureUrl: buyer.user.profilePictureUrl },
      },
      assignedStaff: assignedStaff
        ? { id: assignedStaff.id, email: assignedStaff.email, displayName: resolveDisplayName(assignedStaff) }
        : null,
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
      const rows = await this.prisma.$queryRaw<{ id: string; count: bigint | number }[]>`
        SELECT m."chatSessionId" AS id, COUNT(*) AS count
        FROM "Message" m
        JOIN "ChatSession" s ON s."id" = m."chatSessionId"
        WHERE m."chatSessionId" IN (${Prisma.join(ids)})
          AND m."kind"::text IN (${Prisma.join(kinds)})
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

  /**
   * Marca la conversación como VENTA_CONCLUIDA cuando el comprador paga
   * (la orden pasa a HELD_IN_ESCROW). Se busca por el trío
   * (comprador, vendedor, producto) y no por orderId, porque una sesión solo
   * guarda el enlace a su primera orden (ver linkOrderToSession) y una
   * recompra no quedaría reflejada.
   *
   * Solo avanza desde CONSULTA_NUEVA / POR_CONCRETAR: nunca pisa una sesión
   * en CERRADO_DISPUTA ni reescribe una ya concluida.
   */
  async markSaleConcluded(buyerId: string, sellerId: string, productId: string) {
    return this.prisma.chatSession.updateMany({
      where: {
        buyerId,
        sellerId,
        productId,
        stage: { in: [ChatStage.CONSULTA_NUEVA, ChatStage.POR_CONCRETAR] },
      },
      data: { stage: ChatStage.VENTA_CONCLUIDA },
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
      include: { seller: true, buyer: true },
    });

    if (!session) throw new NotFoundException('Sesión no encontrada');
    if (!(await this.resolveParticipant(session, userId))) {
      throw new BadRequestException('No tienes acceso a esta sesión');
    }

    return session;
  }

  async getSessionMessages(chatSessionId: string, userId: string, limit?: number, before?: Date) {
    await this.getSessionForUser(chatSessionId, userId);
    return this.getMessages(chatSessionId, limit, before);
  }
}
