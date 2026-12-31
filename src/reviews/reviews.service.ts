import { assertPublicStoreVisible } from '../plans/store-availability';
import { Injectable, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { resolveDisplayName } from '../users/display-name.util';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateReviewDto } from './dto/create-review.dto';
import { UpdateReviewDto } from './dto/update-review.dto';
import { SellerReplyDto } from './dto/seller-reply.dto';
import { isTextFlagged, sanitizeText } from '../common/utils/content-filter.util';

/** Reseña pública: el autor solo muestra nombre visible y foto (nunca el correo). */
function publicReview<T extends { buyer: { user: { email: string; displayName: string | null; profilePictureUrl: string | null } } }>(r: T) {
  const { buyer, ...rest } = r;
  return {
    ...rest,
    buyer: { user: { displayName: resolveDisplayName(buyer?.user), profilePictureUrl: buyer?.user?.profilePictureUrl ?? null } },
  };
}

@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async createChatReview(chatSessionId: string, userId: string, dto: CreateReviewDto) {
    const session = await this.prisma.chatSession.findUnique({
      where: { id: chatSessionId },
      select: {
        buyerId: true,
        sellerId: true,
        orderId: true,
        stage: true,
        buyer: { select: { userId: true } },
      },
    });
    if (!session) throw new NotFoundException('Chat no encontrado');
    if (session.buyer.userId !== userId) throw new ForbiddenException('Solo el comprador puede reseñar esta compra');
    if (session.stage !== 'VENTA_CONCLUIDA' || session.orderId)
      throw new BadRequestException('Necesitas una compra pagada por chat');
    const comment = dto.comment ? sanitizeText(dto.comment, 1000) : undefined;
    if (!Number.isInteger(dto.rating) || (comment && isTextFlagged(comment)))
      throw new BadRequestException('Calificación o comentario no permitido');
    try {
      return await this.prisma.review.create({
        data: { chatSessionId, buyerId: session.buyerId, sellerId: session.sellerId, rating: dto.rating, comment },
      });
    } catch (error) {
      if (error?.code === 'P2002') throw new BadRequestException('Ya dejaste tu reseña');
      throw error;
    }
  }

  async createReview(orderId: string, userId: string, dto: CreateReviewDto) {
    const buyerProfile = await this.prisma.buyerProfile.findUnique({ where: { userId } });
    if (!buyerProfile) throw new BadRequestException('Perfil de comprador no encontrado');

    // 1. Validar la orden
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      include: { product: true },
    });

    if (!order) throw new NotFoundException('Orden no encontrada');
    if (order.buyerId !== buyerProfile.id) throw new BadRequestException('No eres el comprador de esta orden');

    const coordinatedDeliveryComplete =
      order.fulfillmentMode === 'COORDINATED' &&
      order.deliveryStatus === 'DELIVERED' &&
      !!order.sellerDeliveredAt &&
      !!order.buyerConfirmedAt &&
      (order.paymentStatus === 'HELD_IN_ESCROW' || order.paymentStatus === 'PROCESSING_PAYOUT');
    if (order.paymentStatus !== 'RELEASED_TO_SELLER' && !coordinatedDeliveryComplete) {
      throw new BadRequestException('No puedes reseñar una orden antes de que el pago haya sido liberado al vendedor');
    }

    // 2. Verificar si ya existe una reseña para esta orden.
    // Nota: la restricción @unique(orderId) del modelo Review es global, no
    // condicionada a deletedAt — y no se puede aflojar a un índice único
    // parcial sin cambiar antes la relación Order<->Review de 1:1 a 1:N
    // (Prisma exige que orderId sea @unique mientras OrderTicket.review sea
    // `Review?` singular). Ver el comentario en schema.prisma sobre Review.
    // Por eso, intencionalmente NO filtramos por deletedAt acá: si lo
    // hiciéramos, este findUnique no vería una reseña oculta, pero el
    // create() de todas formas fallaría contra la restricción de la base de
    // datos con un error 500 en vez de este 400 controlado. Mientras la
    // relación siga siendo 1:1, una orden solo puede tener una reseña en
    // toda su historia, visible u oculta — es una decisión de modelo de
    // datos, no un bug.
    const existing = await this.prisma.review.findUnique({ where: { orderId } });
    if (existing) throw new BadRequestException('Ya dejaste una reseña para esta orden');

    // 3. Sanear y filtrar el comentario antes de guardarlo (mismo criterio
    // que el chat: lenguaje ofensivo, correos y enlaces ajenos a WhatsApp). A
    // diferencia del chat, acá no hay columna `flaggedByFilter` en el
    // modelo `Review` (agregarla sería otro cambio de schema pendiente), así
    // que en vez de censurar-y-guardar simplemente rechazamos el comentario.
    const comment = dto.comment ? sanitizeText(dto.comment, 1000) : undefined;
    if (comment && isTextFlagged(comment)) {
      throw new BadRequestException(
        'El comentario contiene contenido no permitido (lenguaje ofensivo, correos o enlaces ajenos a WhatsApp)',
      );
    }

    // 4. Crear reseña
    const review = await this.prisma.review.create({
      data: {
        orderId,
        buyerId: buyerProfile.id,
        sellerId: order.product.sellerId,
        rating: dto.rating,
        comment,
      },
    });

    // 5. Notificar al vendedor
    const sellerUser = await this.prisma.sellerProfile.findUnique({
      where: { id: order.product.sellerId },
      select: { userId: true },
    });

    if (sellerUser) {
      try {
        await this.notificationsService.createNotification(
          sellerUser.userId,
          '¡Has recibido una nueva reseña!',
          `El comprador calificó tu venta de ORD-${orderId} con ${dto.rating} estrellas.`,
          'ORDER',
          `/orders/${orderId}`,
        );
      } catch (err) {
        // Notification failure shouldn't fail the review creation
        console.error(`Error enviando notificación de nueva reseña al vendedor ${sellerUser.userId}`, err);
      }
    }

    return review;
  }

  /**
   * Reseñas públicas de un producto (vía la orden que las originó — el
   * modelo `Review` no tiene `productId` propio, solo `sellerId`), más el
   * resumen de rating (promedio + total) calculado al vuelo con Prisma
   * `aggregate` — no depende de ningún campo cacheado en `Product`.
   */
  async getProductReviews(productId: string, page = 1, limit = 20, admin = false) {
    const product = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!product) throw new NotFoundException('Producto no encontrado');
    if (!admin) await assertPublicStoreVisible(this.prisma, product.sellerId);

    const take = Math.min(Math.max(limit || 20, 1), 50);
    const skip = Math.max(page - 1, 0) * take;
    const where = { deletedAt: null, OR: [{ order: { productId } }, { chatSession: { productId } }] };

    const [items, summary] = await Promise.all([
      this.prisma.review.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          rating: true,
          comment: true,
          createdAt: true,
          sellerReply: true,
          sellerRepliedAt: true,
          buyer: { select: { user: { select: { email: true, displayName: true, profilePictureUrl: true } } } },
        },
      }),
      this.prisma.review.aggregate({ where, _avg: { rating: true }, _count: true }),
    ]);

    return {
      items: items.map(publicReview),
      page,
      limit: take,
      averageRating: summary._avg.rating ?? 0,
      totalReviews: summary._count,
    };
  }

  /**
   * Reseñas públicas recibidas por un vendedor, más el resumen de rating.
   */
  async getSellerReviews(sellerId: string, page = 1, limit = 20, admin = false) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { id: sellerId } });
    if (!seller) throw new NotFoundException('Vendedor no encontrado');
    if (!admin) await assertPublicStoreVisible(this.prisma, sellerId);

    const take = Math.min(Math.max(limit || 20, 1), 50);
    const skip = Math.max(page - 1, 0) * take;
    const where = { deletedAt: null, sellerId };

    const [items, summary] = await Promise.all([
      this.prisma.review.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          rating: true,
          comment: true,
          createdAt: true,
          sellerReply: true,
          sellerRepliedAt: true,
          buyer: { select: { user: { select: { email: true, displayName: true, profilePictureUrl: true } } } },
        },
      }),
      this.prisma.review.aggregate({ where, _avg: { rating: true }, _count: true }),
    ]);

    return {
      items: items.map(publicReview),
      page,
      limit: take,
      averageRating: summary._avg.rating ?? 0,
      totalReviews: summary._count,
    };
  }

  /** Reseñas que el comprador autenticado ha dejado (excluye las ocultas). */
  async getMyReviews(userId: string) {
    const buyerProfile = await this.prisma.buyerProfile.findUnique({ where: { userId } });
    if (!buyerProfile) throw new BadRequestException('Perfil de comprador no encontrado');

    return this.prisma.review
      .findMany({
        where: { buyerId: buyerProfile.id, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        include: {
          chatSession: { select: { product: { select: { id: true, title: true, imageUrls: true } } } },
          order: {
            select: {
              id: true,
              size: true,
              product: { select: { id: true, title: true, imageUrls: true } },
            },
          },
          seller: { select: { id: true, storeName: true, logoUrl: true } },
        },
      })
      .then((rows) =>
        rows.map(({ order, chatSession, ...r }) => ({
          ...r,
          product: order?.product ?? chatSession?.product ?? null,
          size: order?.size ?? null,
          seller: r.seller ?? null,
        })),
      );
  }

  /**
   * Edita el rating y/o comentario de una reseña propia. Solo el comprador
   * que la escribió puede editarla (verificado contra `review.buyer.userId`,
   * derivado del JWT — nunca de un valor del body), y solo mientras siga
   * visible (no se puede editar una reseña ya eliminada/oculta).
   */
  async updateReview(reviewId: string, userId: string, dto: UpdateReviewDto) {
    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
      include: { buyer: true },
    });
    if (!review) throw new NotFoundException('Reseña no encontrada');
    if (review.deletedAt) throw new BadRequestException('No puedes editar una reseña eliminada');
    if (review.buyer.userId !== userId) throw new ForbiddenException('No eres el autor de esta reseña');

    if (dto.rating === undefined && dto.comment === undefined) {
      throw new BadRequestException('No enviaste ningún cambio (rating o comment)');
    }

    const data: { rating?: number; comment?: string | null } = {};
    if (dto.rating !== undefined) {
      data.rating = dto.rating;
    }
    if (dto.comment !== undefined) {
      const comment = sanitizeText(dto.comment, 1000);
      if (comment && isTextFlagged(comment)) {
        throw new BadRequestException(
          'El comentario contiene contenido no permitido (lenguaje ofensivo, correos o enlaces ajenos a WhatsApp)',
        );
      }
      data.comment = comment || null;
    }

    return this.prisma.review.update({ where: { id: reviewId }, data });
  }

  /**
   * Elimina (soft delete) la propia reseña. Solo el comprador que la
   * escribió puede hacerlo (a diferencia de `adminHideReview`, que es para
   * moderación por un ADMIN sobre cualquier reseña).
   */
  async removeOwnReview(reviewId: string, userId: string) {
    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
      include: { buyer: true },
    });
    if (!review) throw new NotFoundException('Reseña no encontrada');
    if (review.deletedAt) throw new BadRequestException('La reseña ya estaba eliminada');
    if (review.buyer.userId !== userId) throw new ForbiddenException('No eres el autor de esta reseña');

    return this.prisma.review.update({
      where: { id: reviewId },
      data: { deletedAt: new Date() },
    });
  }

  /**
   * Respuesta pública del vendedor a una reseña recibida. Una sola vez por
   * reseña (no hay edición de la respuesta en esta versión) — si el
   * vendedor se equivoca, tiene que reportarlo a soporte como cualquier
   * otro caso, no hay endpoint de auto-corrección todavía.
   */
  async replyToReview(reviewId: string, userId: string, dto: SellerReplyDto) {
    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
      include: { seller: true },
    });
    if (!review) throw new NotFoundException('Reseña no encontrada');
    if (review.deletedAt) throw new BadRequestException('No puedes responder una reseña eliminada');
    if (review.seller.userId !== userId) throw new ForbiddenException('No eres el vendedor de esta reseña');
    if (review.sellerReply) throw new BadRequestException('Ya respondiste esta reseña');

    const reply = sanitizeText(dto.reply, 1000);
    if (!reply) throw new BadRequestException('La respuesta no puede estar vacía');
    if (isTextFlagged(reply)) {
      throw new BadRequestException(
        'La respuesta contiene contenido no permitido (lenguaje ofensivo, correos o enlaces ajenos a WhatsApp)',
      );
    }

    return this.prisma.review.update({
      where: { id: reviewId },
      data: { sellerReply: reply, sellerRepliedAt: new Date() },
    });
  }

  /**
   * Oculta (soft delete) una reseña. Reservado a ADMIN (guardia a nivel de
   * controller), y también usado internamente por `SupportService` cuando se
   * resuelve un `SupportTicket` de tipo REVIEW con `resolutionAction:
   * 'REMOVE_REVIEW'`.
   *
   * Nota importante: `PrismaService` arma un `extendedClient` con soft
   * delete automático (`prisma.extendedClient`), pero ese cliente extendido
   * no está conectado a las llamadas normales (`this.prisma.review.x`) en
   * ningún punto del proyecto que revisamos — el resto del código (ver
   * `ChatService`) filtra `deletedAt` a mano en cada query. Hacemos lo mismo
   * acá (`update` explícito seteando `deletedAt`) en vez de depender de una
   * extensión que de hecho nunca se ejecuta fuera de `extendedClient`.
   */
  async adminHideReview(reviewId: string) {
    const review = await this.prisma.review.findUnique({ where: { id: reviewId } });
    if (!review) throw new NotFoundException('Reseña no encontrada');
    if (review.deletedAt) throw new BadRequestException('La reseña ya estaba oculta');

    return this.prisma.review.update({
      where: { id: reviewId },
      data: { deletedAt: new Date() },
    });
  }
}
