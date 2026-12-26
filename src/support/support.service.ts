import { finishHandoffChat } from '../chat/handoff-chat.util';
import { ProductCacheService } from '../products/product-cache.service';
import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma, SupportEntityType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTicketDto, REPORT_REASONS } from './dto/create-ticket.dto';
import { ResolveTicketDto } from './dto/resolve-ticket.dto';
import { PaymentsService } from '../payments/payments.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { ReviewsService } from '../reviews/reviews.service';
import { NotificationsService } from '../notifications/notifications.service';
import { sanitizeText } from '../common/utils/content-filter.util';

import { EscrowService } from '../escrow/escrow.service';
import { orderCode, ticketCode } from '../common/utils/display-code.util';
import { SUPPORT_TOPIC_LABEL, TICKET_ORIGIN_LABEL, TICKET_ORIGIN_REPORTER, ticketOrigin } from './ticket-origin.util';
import { resolveDisplayName } from '../users/display-name.util';
import { ready, visibleSeller, visibleVideos } from '../videos/video-visibility';

/** Pantallas de la app a las que llevan las notificaciones de soporte. */
const HANDOFF_REVIEW_REASON = 'Revisión de entrega coordinada solicitada por la tienda';
const SUPPORT_LINK = '/support/my-tickets';
const SUPPORT_STAFF_LINK = '/support/tickets';

export const HANDOFF_REVIEW_DELAY_MS = 7 * 86_400_000;

export const MAX_OPEN_GENERAL_TICKETS = 3;
export const MSG_TOO_MANY_GENERAL = 'Ya tienes 3 consultas abiertas. Espera la respuesta de soporte antes de abrir otra.';
export const MSG_GENERAL_ONLY_DISMISS = 'Las consultas GENERAL se cierran con una nota (DISMISS o sin acción)';

@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsService: PaymentsService,
    private readonly paymentIntents: PaymentIntentsService,
    private readonly reviewsService: ReviewsService,
    private readonly notificationsService: NotificationsService,
    private readonly escrowService: EscrowService,
    private readonly productCache: ProductCacheService,
  ) {}

  async closeHandoffReview(tx: Prisma.TransactionClient, orderId: string, buyerUserId: string) {
    await tx.supportTicket.updateMany({
      where: { entityType: 'ORDER', relatedEntityId: orderId, reason: HANDOFF_REVIEW_REASON, creatorId: { not: buyerUserId }, status: 'OPEN' },
      data: { status: 'CLOSED' },
    });
  }

  async createHandoffReview(orderId: string, userId: string, now: Date) {
    return this.prisma.$transaction(async (tx) => {
      const claim = await tx.orderTicket.updateMany({
        where: {
          id: orderId, fulfillmentMode: 'COORDINATED', deliveryStatus: 'AWAITING_HANDOFF',
          paymentStatus: 'HELD_IN_ESCROW', buyerConfirmedAt: null, reviewRequestedAt: null,
          sellerDeliveredAt: { lt: new Date(now.getTime() - HANDOFF_REVIEW_DELAY_MS) },
        },
        data: { reviewRequestedAt: now },
      });
      if (!claim.count) throw new BadRequestException('La revisión ya se solicitó o la orden cambió de estado');
      return tx.supportTicket.create({
        data: { entityType: 'ORDER', relatedEntityId: orderId, reason: HANDOFF_REVIEW_REASON, creatorId: userId },
      });
    });
  }

  async createTicket(dto: CreateTicketDto, userId: string) {
    // GENERAL: consulta sin pedido ni reseña. La "entidad" es la cuenta de quien
    // lo crea (relatedEntityId = su User.id). Máximo de consultas abiertas por usuario.
    if (dto.entityType === 'GENERAL') {
      return this.createGeneralTicket(dto, userId);
    }
    if (!dto.relatedEntityId) throw new BadRequestException('relatedEntityId es obligatorio');
    const relatedEntityId = dto.relatedEntityId;

    const isReport = dto.entityType === 'USER' || dto.entityType === 'PRODUCT' || dto.entityType === 'LIVE' || dto.entityType === 'VIDEO';
    let coordinatedTicket: Awaited<ReturnType<PrismaService['supportTicket']['create']>> | undefined;

    // Si el ticket es sobre una orden, verificar permisos y duplicados
    if (dto.entityType === 'ORDER') {
      const openTicket = await this.prisma.supportTicket.findFirst({
        where: {
          entityType: 'ORDER', relatedEntityId, status: { notIn: ['RESOLVED', 'CLOSED'] },
          NOT: { reason: HANDOFF_REVIEW_REASON, creatorId: { not: userId } },
        }
      });
      if (openTicket) throw new BadRequestException('Ya hay una disputa abierta para esta orden');

      const order = await this.prisma.orderTicket.findUnique({
        where: { id: relatedEntityId },
        include: { product: { include: { seller: true } }, buyer: true }
      });
      if (!order) throw new NotFoundException('Orden no encontrada');

      const isBuyer = order.buyer.userId === userId;
      if (!isBuyer) {
        throw new BadRequestException('Solo el comprador puede disputar esta orden mediante este canal');
      }

      if (order.paymentStatus !== 'HELD_IN_ESCROW') {
        throw new BadRequestException('Solo puedes disputar una orden cuyo pago esté retenido (HELD_IN_ESCROW)');
      }

      if (order.fulfillmentMode === 'COORDINATED') {
        coordinatedTicket = await this.prisma.$transaction(async (tx) => {
          const claim = await tx.orderTicket.updateMany({
            where: { id: order.id, paymentStatus: 'HELD_IN_ESCROW', deliveryStatus: 'AWAITING_HANDOFF' },
            data: { paymentStatus: 'DISPUTED' },
          });
          if (!claim.count) throw new BadRequestException('La orden ya no está pendiente de entrega');
          await finishHandoffChat(tx, order, 'CERRADO_DISPUTA');
          await this.closeHandoffReview(tx, order.id, userId);
          return tx.supportTicket.create({
            data: { entityType: 'ORDER', relatedEntityId, reason: sanitizeText(dto.reason), imageUrls: dto.imageUrls ?? [], creatorId: userId },
          });
        });
      } else {
        const claim = await this.prisma.orderTicket.updateMany({
          where: { id: order.id, paymentStatus: 'HELD_IN_ESCROW' },
          data: { paymentStatus: 'DISPUTED' }
        });

        if (claim.count === 0) {
          throw new BadRequestException('La orden ya no está retenida en escrow o cambió concurrentemente');
        }
      }
    } else if (dto.entityType === 'REVIEW') {
      // Reportar una reseña (p. ej. lenguaje difamatorio que el filtro de
      // contenido de ReviewsService no haya detectado). Mismo patrón que la
      // rama ORDER de arriba: sin duplicados abiertos, y solo el comprador o
      // el vendedor involucrados en esa reseña pueden reportarla.
      const openTicket = await this.prisma.supportTicket.findFirst({
        where: {
          entityType: 'REVIEW',
          relatedEntityId: relatedEntityId,
          status: { notIn: ['RESOLVED', 'CLOSED'] },
        }
      });
      if (openTicket) throw new BadRequestException('Ya hay un reporte abierto para esta reseña');

      const review = await this.prisma.review.findUnique({
        where: { id: relatedEntityId },
        include: { buyer: true, seller: true },
      });
      if (!review) throw new NotFoundException('Reseña no encontrada');

      const isBuyer = review.buyer.userId === userId;
      const isSeller = review.seller.userId === userId;
      if (!isBuyer && !isSeller) {
        throw new BadRequestException('No tienes permisos para reportar esta reseña');
      }
    }

    const sanitizedReason = sanitizeText(dto.reason);

    const data = {
      entityType: dto.entityType,
      relatedEntityId,
      reason: sanitizedReason,
      imageUrls: dto.imageUrls ?? [],
      creatorId: userId,
    };
    const ticket = coordinatedTicket ?? (isReport
      ? await this.createContentReport(data)
      : await this.prisma.supportTicket.create({ data }));

    try {
      await this.notificationsService.createNotification(
        userId,
        'Ticket de soporte creado',
        `Recibimos tu ticket ${ticketCode(ticket.id)}${dto.entityType === 'ORDER' ? ` del pedido ${orderCode(relatedEntityId)}` : ''}. Soporte lo está revisando.`,
        'SUPPORT',
        SUPPORT_LINK,
      );

      if (dto.entityType === 'ORDER') {
        const order = await this.prisma.orderTicket.findUnique({
          where: { id: relatedEntityId },
          include: { product: { include: { seller: { select: { userId: true } } } } }
        });
        if (order) {
          await this.notificationsService.createNotification(
            order.product.seller.userId,
            'Disputa iniciada',
            `El comprador abrió una disputa sobre el pedido ${orderCode(order.id)}.`,
            'ORDER',
            `/orders/${order.id}`
          );
        }
      }
    } catch (err) {
      console.error(`Error enviando notificación al crear ticket ${ticket.id}`, err);
    }

    return ticket;
  }

  private async createContentReport(data: Prisma.SupportTicketUncheckedCreateInput) {
    const { entityType, relatedEntityId, creatorId, reason } = data;
    const category = reason.split(':', 1)[0].trim();
    if (!REPORT_REASONS.some((value) => value === category)) {
      throw new BadRequestException('Motivo de reporte inválido');
    }
    if (entityType === 'USER' && creatorId === relatedEntityId) {
      throw new BadRequestException('No puedes reportarte a ti mismo');
    }

    const videoVisibility = entityType === 'VIDEO'
      ? visibleVideos(await visibleSeller(this.prisma, creatorId), creatorId)
      : {};
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const where = { id: relatedEntityId, deletedAt: null };
          const select = { id: true };
          if (entityType === 'USER' && !await tx.user.findUnique({ where, select })) {
            throw new NotFoundException('Usuario no encontrado');
          }
          if (entityType === 'PRODUCT' && !await tx.product.findUnique({ where, select })) {
            throw new NotFoundException('Producto no encontrado');
          }
          if (entityType === 'VIDEO' && !await tx.storeVideo.findFirst({
            where: { ...where, ...ready(), ...videoVisibility },
            select,
          })) {
            throw new NotFoundException('Video no encontrado');
          }
          if (entityType === 'LIVE' && !await tx.live.findUnique({ where: { id: relatedEntityId }, select })) {
            throw new NotFoundException('Live no encontrado');
          }
          const existing = await tx.supportTicket.findFirst({
            where: { entityType, relatedEntityId, creatorId, status: { in: ['OPEN', 'IN_PROGRESS'] }, deletedAt: null },
            select,
          });
          if (existing) throw new BadRequestException('Ya reportaste esto; soporte lo está revisando');
          return tx.supportTicket.create({ data });
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034' || attempt >= 3) {
          throw error;
        }
      }
    }
  }

  /**
   * Consulta GENERAL (cuenta, cobros, repartidor, otro). No toca órdenes ni
   * fondos: el admin la responde cerrándola con una nota (DISMISS o sin acción).
   */
  private async createGeneralTicket(dto: CreateTicketDto, userId: string) {
    const open = await this.prisma.supportTicket.count({
      where: { creatorId: userId, entityType: 'GENERAL', status: { in: ['OPEN', 'IN_PROGRESS'] }, deletedAt: null },
    });
    if (open >= MAX_OPEN_GENERAL_TICKETS) throw new BadRequestException(MSG_TOO_MANY_GENERAL);

    const ticket = await this.prisma.supportTicket.create({
      data: {
        entityType: 'GENERAL',
        relatedEntityId: userId,
        topic: dto.topic ?? 'OTHER',
        reason: sanitizeText(dto.reason),
        imageUrls: dto.imageUrls ?? [],
        creatorId: userId,
      },
    });
    try {
      await this.notificationsService.createNotification(
        userId,
        'Consulta recibida',
        `Recibimos tu consulta ${ticketCode(ticket.id)}. Te avisaremos cuando soporte responda.`,
        'SUPPORT',
        SUPPORT_LINK,
      );
    } catch (err) {
      console.error(`Error enviando notificación al crear ticket ${ticket.id}`, err);
    }
    // Aviso al equipo de soporte (mismo patrón que los reportes de pago)
    try {
      const staff = await this.prisma.user.findMany({
        where: { roles: { hasSome: ['ADMIN', 'SUPPORT'] }, status: 'ACTIVE', deletedAt: null },
        select: { id: true },
        take: 20,
      });
      for (const s of staff) {
        await this.notificationsService.createNotification(
          s.id,
          'Nueva consulta de soporte',
          `Consulta ${ticketCode(ticket.id)} · ${SUPPORT_TOPIC_LABEL[ticket.topic ?? 'OTHER'] ?? 'Otro'}: ${ticket.reason.slice(0, 120)}`,
          'SUPPORT',
          SUPPORT_STAFF_LINK,
        );
      }
    } catch (err) {
      console.error(`Error avisando a soporte del ticket ${ticket.id}`, err);
    }
    return ticket;
  }

  /**
   * Tickets paginados `{ data, total, page, limit }` (todos para ADMIN, o solo
   * los creados por `creatorId`). Con `withRelated` cada ticket trae
   * `related { storeName, amount, buyerEmail, title }` según su tipo.
   */
  async getTickets(
    query: { status?: any; entityType?: SupportEntityType; page?: number; limit?: number } = {},
    creatorId?: string,
    withRelated = false,
  ) {
    const take = Math.min(Math.max(query.limit || 50, 1), 100);
    const page = Math.max(query.page || 1, 1);
    const where: Prisma.SupportTicketWhereInput = {
      deletedAt: null,
      ...(creatorId ? { creatorId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.supportTicket.count({ where }),
      this.prisma.supportTicket.findMany({ where, orderBy: { createdAt: 'desc' }, take, skip: (page - 1) * take }),
    ]);
    const creatorIds = [...new Set(rows.filter((t) => ticketOrigin(t.reason) === 'USER').map((t) => t.creatorId).filter(Boolean))];
    const creators = creatorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, email: true, displayName: true } })
      : [];
    const names = new Map(creators.map((u) => [u.id, resolveDisplayName(u)]));
    const decorated = rows.map((t) => this.decorate(t, names));
    const data = withRelated ? await this.attachRelated(decorated) : decorated;
    return { data, total, page, limit: take };
  }

  /**
   * Campos para mostrar: `code` (#17E40CA6), `orderCode` (#JST-06B14F02) en
   * tickets de pedido, y `origin` (USER | RIDER | SUPPORT | SYSTEM): quién lo
   * abrió de verdad. `creatorId` sigue siendo el comprador (dueño del caso).
   */
  private decorate<T extends { id: string; entityType: string; relatedEntityId: string; reason: string; creatorId?: string }>(t: T, names?: Map<string, string>) {
    const origin = ticketOrigin(t.reason);
    return {
      ...t,
      code: ticketCode(t.id),
      orderCode: t.entityType === 'ORDER' ? orderCode(t.relatedEntityId) : null,
      origin,
      originLabel: TICKET_ORIGIN_LABEL[origin],
      // «Reportado por …»: Sistema / Repartidor / Soporte, o el nombre de quien lo abrió (BN4)
      reportedBy: {
        type: origin,
        displayName: origin === 'USER' ? (t.creatorId ? names?.get(t.creatorId) ?? null : null) : TICKET_ORIGIN_REPORTER[origin],
        userId: origin === 'USER' ? t.creatorId ?? null : null,
      },
    };
  }

  /** Datos de la entidad de cada ticket para listar disputas sin una petición por ticket. */
  private async attachRelated<T extends { entityType: string; relatedEntityId: string }>(tickets: T[]) {
    const ids = (type: string) => tickets.filter((t) => t.entityType === type).map((t) => t.relatedEntityId);
    const [orders, intents, reviews, creators, products, videos, lives] = await Promise.all([
      this.prisma.orderTicket.findMany({
            where: { id: { in: ids('ORDER') } },
            select: {
              id: true,
              totalAmount: true,
              product: { select: { title: true, seller: { select: { id: true, storeName: true } } } },
              buyer: { select: { user: { select: { email: true } } } },
            },
          }),
      this.prisma.paymentIntent.findMany({
            where: { id: { in: ids('PAYMENT') } },
            select: {
              id: true,
              totalAmount: true,
              buyer: { select: { user: { select: { email: true } } } },
              seller: { select: { id: true, storeName: true, user: { select: { email: true } } } },
            },
          }),
      this.prisma.review.findMany({
            where: { id: { in: ids('REVIEW') } },
            select: {
              id: true,
              rating: true,
              seller: { select: { id: true, storeName: true } },
              buyer: { select: { user: { select: { email: true } } } },
              chatSession:{select:{product:{select:{title:true}}}},
              order: { select: { totalAmount: true, product: { select: { title: true } } } },
            },
          }),
      this.prisma.user.findMany({
            where: { id: { in: [...ids('GENERAL'), ...ids('USER')] } },
            select: { id: true, email: true, phone: true, displayName: true, sellerProfile: { select: { id: true, storeName: true } } },
          }),
      ids('PRODUCT').length ? this.prisma.product.findMany({
        where: { id: { in: ids('PRODUCT') } },
        select: { id: true, title: true },
      }) : [],
      ids('VIDEO').length ? this.prisma.storeVideo.findMany({
        where: { id: { in: ids('VIDEO') } },
        select: { id: true, caption: true, sellerId: true, seller: { select: { storeName: true } } },
      }) : [],
      ids('LIVE').length ? this.prisma.live.findMany({
        where: { id: { in: ids('LIVE') } },
        select: { id: true, title: true },
      }) : [],
    ]);
    return tickets.map((t) => {
      let related: Record<string, unknown> | null = null;
      if (t.entityType === 'ORDER') {
        const o = orders.find((x) => x.id === t.relatedEntityId);
        if (o) related = { sellerId: o.product.seller.id, storeName: o.product.seller.storeName, amount: o.totalAmount, buyerEmail: o.buyer.user.email, title: o.product.title, displayTitle: `Disputa del pedido ${orderCode(o.id)}: ${o.product.title}` };
      } else if (t.entityType === 'PAYMENT') {
        const i = intents.find((x) => x.id === t.relatedEntityId);
        if (i) related = { sellerId: i.seller?.id ?? null, storeName: i.seller?.storeName ?? null, amount: i.totalAmount, buyerEmail: i.buyer?.user.email ?? i.seller?.user.email ?? null, title: null };
      } else if (t.entityType === 'REVIEW') {
        const r = reviews.find((x) => x.id === t.relatedEntityId);
        if (r) related = { sellerId: r.seller.id, storeName: r.seller.storeName, amount: r.order?.totalAmount??null, buyerEmail: r.buyer.user.email, title: r.order?.product.title??r.chatSession?.product.title??null };
      } else if (t.entityType === 'VIDEO') {
        const v = [...videos].find((x) => x.id === t.relatedEntityId);
        if (v) related = { sellerId: v.sellerId, storeName: v.seller?.storeName ?? null, amount: null, buyerEmail: null, title: v.caption };
      } else if (t.entityType === 'PRODUCT' || t.entityType === 'LIVE') {
        const entity = (t.entityType === 'PRODUCT' ? products : lives).find((x) => x.id === t.relatedEntityId);
        if (entity) related = { sellerId: null, storeName: null, amount: null, buyerEmail: null, title: entity.title };
      } else if (t.entityType === 'GENERAL' || t.entityType === 'USER') {
        const u = creators.find((x) => x.id === t.relatedEntityId);
        if (u) related = { sellerId: u.sellerProfile?.id ?? null, storeName: u.sellerProfile?.storeName ?? null, amount: null, buyerEmail: u.email, title: null, userName: t.entityType === 'USER' ? resolveDisplayName(u) : u.displayName ?? null, phone: u.phone };
      }
      return { ...t, related };
    });
  }

  /** @deprecated usar getTickets */
  async getAllTickets() {
    return this.getTickets();
  }

  async resolveTicket(
    ticketId: string,
    adminId: string,
    resolveDto: ResolveTicketDto,
  ) {
    const { resolutionAction, amountToRefund, refundDeliveryFee } = resolveDto;
    let refunded = new Prisma.Decimal(0);

    const claimResult = await this.prisma.supportTicket.updateMany({
      where: {
        id: ticketId,
        status: 'OPEN'
      },
      data: {
        status: 'IN_PROGRESS',
        supportAgentId: adminId
      }
    });

    if (claimResult.count === 0) {
      throw new ConflictException('El ticket ya fue resuelto, cerrado o está siendo procesado por otro agente');
    }

    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw new NotFoundException('Ticket no encontrado');

    try {
      if (ticket.entityType === 'GENERAL' && resolutionAction && resolutionAction !== 'DISMISS') {
        throw new BadRequestException(MSG_GENERAL_ONLY_DISMISS);
      }
      if (ticket.entityType === 'ORDER' && resolutionAction) {
        const order = await this.prisma.orderTicket.findUnique({
          where: { id: ticket.relatedEntityId },
          include: { saleOffer: { select: { variantId: true } } },
        });
        if (order) {
          if (order.fulfillmentMode === 'COORDINATED' && ticket.reason === HANDOFF_REVIEW_REASON && resolutionAction !== 'DISMISS') {
            const buyer = await this.prisma.buyerProfile.findUnique({ where: { id: order.buyerId }, select: { userId: true } });
            if (ticket.creatorId !== buyer?.userId) throw new BadRequestException('La revisión de entrega se cierra con una nota. Las confirmaciones del pedido se registran por separado.');
          }
          if (resolutionAction === 'REFUND_BUYER') {
            // El QR es único por checkout: se reembolsa contra el PaymentIntent
            // (solo el monto de esta orden; nunca más de lo cobrado).
            await this.paymentIntents.refund(
              order.paymentIntentId,
              order.totalAmount,
              `Reembolso total por ticket ${ticket.id}`,
              `refund-total-${ticket.id}-${order.id}`
            );

            await this.prisma.$transaction([
              this.prisma.orderTicket.update({
                where: { id: order.id },
                data: { paymentStatus: 'REFUNDED' }
              }),
              ...(order.fulfillmentMode === 'COORDINATED' ? [finishHandoffChat(this.prisma, order, 'VENTA_CONCLUIDA')] : []),
              // El stock reservado ya se descontó al confirmar el pago: solo vuelve al disponible.
              this.prisma.product.update({
                where: { id: order.productId },
                data: {
                  stockAvailable: { increment: order.quantity },
                  ...(order.saleOffer?.variantId ? { variants: { update: {
                    where: { id: order.saleOffer.variantId }, data: { stockAvailable: { increment: order.quantity } },
                  } } } : {}),
                }
              }),
              this.prisma.paymentLog.create({
                data: {
                  orderId: order.id,
                  paymentIntentId: order.paymentIntentId,
                  eventType: 'REFUND_COMPLETED',
                  amount: order.totalAmount,
                  idempotencyKey: `refund-${order.id}-${Date.now()}`
                }
              })
            ]);
            await this.productCache.invalidate([order.productId]);
            refunded = refunded.add(order.totalAmount);
            if (refundDeliveryFee) refunded = refunded.add(await this.refundShipmentFee(order, ticket.id));
          } else if (resolutionAction === 'PARTIAL_REFUND') {
            if (!amountToRefund || amountToRefund <= 0 || amountToRefund >= Number(order.totalAmount)) {
              throw new BadRequestException('El monto de devolución parcial debe ser mayor a 0 y menor al total de la orden');
            }

            await this.paymentIntents.refund(
              order.paymentIntentId,
              amountToRefund,
              `Reembolso parcial por ticket ${ticket.id}`,
              `refund-partial-${ticket.id}-${order.id}-${amountToRefund}`
            );

            const newTotalForSeller = Number(order.totalAmount) - amountToRefund;
            refunded = refunded.add(amountToRefund);

            await this.prisma.$transaction([
              this.prisma.orderTicket.update({
                where: { id: order.id },
                data: {
                  totalAmount: newTotalForSeller,
                  paymentStatus: 'HELD_IN_ESCROW'
                }
              }),
              this.prisma.paymentLog.create({
                data: {
                  orderId: order.id,
                  paymentIntentId: order.paymentIntentId,
                  eventType: 'PARTIAL_REFUND_COMPLETED',
                  amount: amountToRefund,
                  idempotencyKey: `partial-refund-${order.id}-${Date.now()}`
                }
              })
            ]);
            await this.escrowService.releaseNow(order.id);
          } else if (resolutionAction === 'RELEASE_TO_SELLER') {
            await this.escrowService.releaseNow(order.id);
          }
          if (order.fulfillmentMode === 'COORDINATED' && (resolutionAction === 'PARTIAL_REFUND' || resolutionAction === 'RELEASE_TO_SELLER')) {
            await finishHandoffChat(this.prisma, order, 'VENTA_CONCLUIDA');
          }
        }
      } else if (ticket.entityType === 'REVIEW' && resolutionAction === 'REMOVE_REVIEW') {
        const review = await this.prisma.review.findUnique({ where: { id: ticket.relatedEntityId } });
        if (review && !review.deletedAt) {
          await this.reviewsService.adminHideReview(ticket.relatedEntityId);
        }
      }

      const updated = await this.prisma.supportTicket.update({
        where: { id: ticketId },
        data: {
          status: 'RESOLVED',
          resolutionAction: resolutionAction ?? 'DISMISS',
          resolutionNote: resolveDto.resolutionNote ? sanitizeText(resolveDto.resolutionNote) : null,
          refundedAmount: refunded.gt(0) ? refunded : null,
          resolvedAt: new Date(),
        }
      });

      try {
        await this.notificationsService.createNotification(
          ticket.creatorId,
          'Ticket de soporte resuelto',
          ticket.entityType === 'GENERAL' && updated.resolutionNote
            ? `Soporte respondió tu consulta ${ticketCode(ticket.id)}: ${updated.resolutionNote.slice(0, 300)}`
            : `Tu ticket ${ticketCode(ticket.id)}${ticket.entityType === 'ORDER' ? ` del pedido ${orderCode(ticket.relatedEntityId)}` : ''} fue resuelto.`,
          'SUPPORT',
          SUPPORT_LINK,
        );
      } catch (err) {
        console.error(`Error enviando notificación al resolver ticket ${ticket.id}`, err);
      }

      return updated;
    } catch (error) {
      await this.prisma.supportTicket.update({
        where: { id: ticketId },
        data: {
          status: 'OPEN',
          supportAgentId: null
        }
      });
      throw error;
    }
  }

  /**
   * Devuelve el costo de envío (delivery + recargo interciudad) del envío de
   * la orden, una sola vez por envío y solo si NO se entregó. Si la pasarela
   * falla, el reembolso del producto ya hecho no se revierte: queda un log
   * DELIVERY_FEE_REFUND_FAILED para gestionarlo a mano.
   */
  private async refundShipmentFee(order: { id: string; paymentIntentId: string; shipmentId: string | null }, ticketId: string): Promise<number> {
    if (!order.shipmentId) return 0;
    const shipment = await this.prisma.shipment.findUnique({ where: { id: order.shipmentId } });
    if (!shipment || shipment.status === 'DELIVERED') return 0;
    const key = `delivery-fee-refund-${shipment.id}`;
    const done = await this.prisma.paymentLog.findUnique({ where: { idempotencyKey: key } });
    if (done) return 0;
    const amount = Number(shipment.deliveryFee) + Number(shipment.intercityFee);
    if (amount <= 0) return 0;
    let eventType = 'DELIVERY_FEE_REFUNDED';
    try {
      await this.paymentIntents.refund(order.paymentIntentId, amount, `Devolución del costo de envío por ticket ${ticketId}`, key);
    } catch (err) {
      eventType = 'DELIVERY_FEE_REFUND_FAILED';
      console.error(`No se pudo devolver el costo de envío del envío ${shipment.id}`, err);
    }
    await this.prisma.paymentLog.create({
      data: {
        orderId: order.id,
        paymentIntentId: order.paymentIntentId,
        shipmentId: shipment.id,
        eventType,
        amount,
        idempotencyKey: eventType === 'DELIVERY_FEE_REFUNDED' ? key : `${key}-failed-${Date.now()}`,
      },
    });
    if (eventType !== 'DELIVERY_FEE_REFUNDED') return 0;
    await this.prisma.shipment.update({ where: { id: shipment.id }, data: { deliveryFeeRefunded: true } });
    return amount;
  }

  /**
   * Indicadores del panel. Cada contador dice de dónde sale, para que no se
   * confundan cosas distintas (KYC de la tienda ≠ verificación de identidad).
   */
  async getAdminStats() {
    const [totalUsers, totalOrders, escrowFunds, kycPending, identityInReview, riderApplicationsPending, failedDeliveries, openDisputes, payoutsFailed] =
      await Promise.all([
        this.prisma.user.count(),
        this.prisma.orderTicket.count(),
        this.prisma.orderTicket.aggregate({ where: { paymentStatus: 'HELD_IN_ESCROW' }, _sum: { totalAmount: true } }),
        // = GET /admin/kyc-pending (KYC de tiendas: PENDING + MANUAL_REVIEW)
        this.prisma.sellerProfile.count({ where: { kycStatus: { in: ['PENDING', 'MANUAL_REVIEW'] } } }),
        // = GET /admin/identity/verifications (por defecto MANUAL_REVIEW): rostro + CI de cualquier rol
        this.prisma.identityVerification.count({ where: { status: 'MANUAL_REVIEW' } }),
        // = GET /admin/delivery/applications enviadas
        this.prisma.riderApplication.count({ where: { status: 'SUBMITTED' } }),
        // Envíos que están ahora en FAILED_DELIVERY (esperando reintento o devolución)
        this.prisma.shipment.count({ where: { status: 'FAILED_DELIVERY' } }),
        this.prisma.supportTicket.count({ where: { entityType: 'ORDER', status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
        this.prisma.orderTicket.count({ where: { payoutFailedAt: { not: null }, paymentStatus: 'HELD_IN_ESCROW' } }),
      ]);

    return {
      totalUsers,
      totalOrders,
      // Siempre string, como el resto de los montos Decimal
      fundsInEscrow: (escrowFunds._sum.totalAmount ?? new Prisma.Decimal(0)).toString(),
      kycPending,
      identityInReview,
      riderApplicationsPending,
      failedDeliveries,
      openDisputes,
      payoutsFailed,
    };
  }
}
