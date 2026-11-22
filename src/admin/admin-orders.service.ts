import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ZONE_VIEW_SELECT } from '../delivery/delivery-zones/zone.util';
import { SHIPMENT_RIDERS_INCLUDE, withRiders } from '../delivery/rider-contact.util';
import { resolveDisplayName } from '../users/display-name.util';
import { AdminOrdersQueryDto } from './dto/admin-orders.dto';

const BO_OFFSET = '-04:00';
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_PREFIX_RE = /^[0-9a-f-]{4,36}$/i;

/** Fila del listado (sin costo/capital de la tienda, sin QR ni PIN). */
const ADMIN_ORDER_LIST_SELECT = {
  id: true,
  createdAt: true,
  updatedAt: true,
  totalAmount: true,
  quantity: true,
  size: true,
  serviceFeeAmount: true,
  commissionPercentage: true,
  deliveryStatus: true,
  paymentStatus: true,
  confirmationDeadline: true,
  payoutAttempt: true,
  payoutFailedAt: true,
  payoutFailureCode: true,
  payoutFailureReason: true,
  paymentIntentId: true,
  shipmentId: true,
  product: { select: { id: true, title: true, imageUrls: true, status: true } },
  buyer: { select: { id: true, userId: true, user: { select: { email: true, phone: true, displayName: true } } } },
  shipment: {
    select: { id: true, status: true, deliveryType: true, isIntercity: true, deliveryFee: true, intercityFee: true, deliveredAt: true, destCity: true },
  },
  paymentIntent: { select: { id: true, status: true, totalAmount: true, paidAt: true, qrExpiresAt: true } },
} satisfies Prisma.OrderTicketSelect;

/**
 * Búsqueda de órdenes para soporte (admin): por código, comprador o tienda.
 * El "código" que muestra el front (#JST-…) se toma como el comienzo del id.
 */
@Injectable()
export class AdminOrdersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Normaliza lo que escribió soporte: "#JST-98440" → "98440". */
  static normalizeCode(q: string): string {
    return q.trim().replace(/^#/, '').replace(/^jst-?/i, '').trim();
  }

  private searchWhere(rawQ: string): Prisma.OrderTicketWhereInput {
    const q = rawQ.trim();
    const code = AdminOrdersService.normalizeCode(q).toLowerCase();
    const or: Prisma.OrderTicketWhereInput[] = [];

    if (UUID_RE.test(code)) {
      or.push({ id: code }, { paymentIntentId: code }, { shipmentId: code });
    } else if (ID_PREFIX_RE.test(code)) {
      or.push({ id: { startsWith: code } }, { paymentIntentId: { startsWith: code } }, { shipmentId: { startsWith: code } });
    }

    if (q.includes('@') || q.length >= 3) {
      or.push(
        { buyer: { user: { email: { contains: q, mode: 'insensitive' } } } },
        { product: { seller: { user: { email: { contains: q, mode: 'insensitive' } } } } },
        { product: { seller: { storeName: { contains: q, mode: 'insensitive' } } } },
      );
    }
    const digits = q.replace(/[^\d]/g, '');
    if (digits.length >= 6) {
      or.push(
        { buyer: { user: { phone: { contains: digits } } } },
        { shipment: { dropoffPhone: { contains: digits } } },
        { product: { seller: { user: { phone: { contains: digits } } } } },
      );
    }
    // Nada reconocible: no devolver todo
    return or.length ? { OR: or } : { id: '__sin_resultados__' };
  }

  private parseDate(value: string | undefined, endOfDay: boolean): Date | undefined {
    if (!value) return undefined;
    const d = new Date(DATE_ONLY.test(value) ? `${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}${BO_OFFSET}` : value);
    if (isNaN(d.getTime())) throw new BadRequestException('Rango de fechas inválido');
    return d;
  }

  async search(query: AdminOrdersQueryDto) {
    const take = Math.min(Math.max(query.limit || 20, 1), 100);
    const page = Math.max(query.page || 1, 1);
    const from = this.parseDate(query.from, false);
    const to = this.parseDate(query.to, true);
    if (from && to && from > to) throw new BadRequestException('Rango de fechas inválido');

    const and: Prisma.OrderTicketWhereInput[] = [{ deletedAt: null }];
    if (query.q?.trim()) and.push(this.searchWhere(query.q));
    if (query.status) and.push({ deliveryStatus: query.status });
    if (query.paymentStatus) and.push({ paymentStatus: query.paymentStatus });
    if (query.payoutFailed === true) and.push({ payoutFailedAt: { not: null } });
    if (query.payoutFailed === false) and.push({ payoutFailedAt: null });
    if (query.sellerId) and.push({ product: { sellerId: query.sellerId } });
    if (query.buyerId) and.push({ OR: [{ buyerId: query.buyerId }, { buyer: { userId: query.buyerId } }] });
    if (from || to) and.push({ createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } });
    const where: Prisma.OrderTicketWhereInput = { AND: and };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.orderTicket.count({ where }),
      this.prisma.orderTicket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        skip: (page - 1) * take,
        select: {
          ...ADMIN_ORDER_LIST_SELECT,
          product: {
            select: {
              ...ADMIN_ORDER_LIST_SELECT.product.select,
              seller: { select: { id: true, storeName: true, logoUrl: true, user: { select: { email: true, phone: true } } } },
            },
          },
        },
      }),
    ]);

    // Ticket abierto de cada orden (disputas), para ir directo desde la lista
    const openTickets = rows.length
      ? await this.prisma.supportTicket.findMany({
          where: { entityType: 'ORDER', relatedEntityId: { in: rows.map((r) => r.id) }, status: { in: ['OPEN', 'IN_PROGRESS'] }, deletedAt: null },
          select: { id: true, relatedEntityId: true },
        })
      : [];

    const data = rows.map(({ product, buyer, ...o }) => ({
      ...o,
      product: { id: product.id, title: product.title, imageUrl: product.imageUrls?.[0] ?? null, status: product.status },
      seller: {
        id: product.seller.id,
        storeName: product.seller.storeName,
        logoUrl: product.seller.logoUrl,
        email: product.seller.user?.email ?? null,
        phone: product.seller.user?.phone ?? null,
      },
      buyer: {
        id: buyer.id,
        userId: buyer.userId,
        displayName: resolveDisplayName(buyer.user),
        email: buyer.user.email,
        phone: buyer.user.phone,
      },
      openTicketId: openTickets.find((t) => t.relatedEntityId === o.id)?.id ?? null,
    }));
    return { data, total, page, limit: take };
  }

  /** Detalle completo para soporte (misma forma que GET /orders/:id, sin el QR). */
  async detail(orderId: string) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      include: {
        product: {
          include: {
            seller: {
              select: {
                id: true,
                userId: true,
                storeName: true,
                logoUrl: true,
                department: true,
                city: true,
                pickupZoneId: true,
                pickupZone: { select: ZONE_VIEW_SELECT },
                pickupReference: true,
                pickupPhone: true,
                user: { select: { email: true, phone: true } },
              },
            },
          },
        },
        buyer: { select: { id: true, userId: true, user: { select: { email: true, displayName: true, phone: true, profilePictureUrl: true } } } },
        shipment: { include: { dropoffZone: { select: ZONE_VIEW_SELECT }, ...SHIPMENT_RIDERS_INCLUDE } },
        paymentIntent: true,
        readyBy: { select: { id: true, email: true, displayName: true } },
      },
    });
    if (!order) throw new NotFoundException('Orden no encontrada');

    const tickets = await this.prisma.supportTicket.findMany({
      where: { entityType: 'ORDER', relatedEntityId: order.id, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    const { buyer, readyBy, shipment, paymentIntent, product, ...rest } = order;
    const { qrCodeUrl, providerRef, ...intent } = paymentIntent;
    return {
      ...rest,
      product, // costPrice ya viene omitido (omit global de PrismaService)
      buyer: { ...buyer, user: { ...buyer.user, displayName: resolveDisplayName(buyer.user) } },
      readyBy: readyBy ? { id: readyBy.id, displayName: resolveDisplayName(readyBy) } : null,
      shipment: shipment ? withRiders(shipment) : null,
      paymentIntent: intent,
      tickets,
    };
  }
}
