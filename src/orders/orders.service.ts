import { assertStoreActive } from '../plans/store-availability';
import { finishHandoffChat } from '../chat/handoff-chat.util';
import { EscrowService } from '../escrow/escrow.service';
import { ProductCacheService } from '../products/product-cache.service';
import { sanitizeText } from '../common/utils/content-filter.util';
import { ZONE_VIEW_SELECT } from '../delivery/delivery-zones/zone.util';
import { Injectable, BadRequestException, NotFoundException, Logger, Inject, forwardRef, ForbiddenException, Optional } from '@nestjs/common';
import { resolveSellerTerms } from '../plans/commission.util';
import { SubscriptionsService } from '../plans/subscriptions.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { NotificationsService, NotificationType } from '../notifications/notifications.service';
import { ChatService } from '../chat/chat.service';
import { HANDOFF_REVIEW_DELAY_MS, SupportService } from '../support/support.service';
import { FeaturedService } from '../featured/featured.service';
import { FeaturedCreditsService } from '../featured/featured-credits.service';
import { CheckoutService } from './checkout.service';
import { CreateOrderDto, QuoteOrderDto } from './dto/create-order.dto';
import { WebhookPaymentDto } from './dto/webhook-payment.dto';
import { DeliveryStatus, DeliveryType, IntentStatus, PaymentPurpose, PaymentStatus, Prisma } from '@prisma/client';
import { decrypt } from '../utils/encryption.util';
import { CheckoutSettlementService, ReceivedPayment } from './checkout-settlement.service';
import { LatePaymentService } from './late-payment.service';
import { assertTransition } from '../delivery/shipment-state';
import { parsePayoutKey } from '../escrow/payout-key.util';
import { findStoreForUser, getStoreAccess } from '../common/utils/store-access.util';
import { netOf, profitOf } from '../common/utils/earnings.util';
import { RIDER_CONTACT_SELECT, withRiders } from '../delivery/rider-contact.util';
import { resolveDisplayName } from '../users/display-name.util';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { emitShipmentUpdated } from '../common/realtime/realtime-events';
import { orderCode } from '../common/utils/display-code.util';
import { estimateByShifts } from '../delivery/shifts/shift-schedule';
import { boliviaDayLabel, isoDay } from '../delivery/warehouses/route-window.util';
import { CoinsService } from '../lives/coins.service';
import { GiftPayoutsService } from '../lives/gift-payouts.service';
import { PriorityDispatchService } from '../delivery/shifts/priority-dispatch.service';

/** Datos públicos del vendedor que pueden ver comprador y repartidor en una orden. */
const ORDER_SELLER_SELECT = {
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
} satisfies Prisma.SellerProfileSelect;

/** Datos del comprador necesarios para coordinar la entrega (sin datos internos). */
const ORDER_BUYER_SELECT = {
  id: true,
  userId: true,
  user: { select: { email: true, displayName: true, phone: true, profilePictureUrl: true } },
} satisfies Prisma.BuyerProfileSelect;

/** Envío sin el PIN cifrado. */
const SHIPMENT_RIDERS_INCLUDE_LOCAL = {
  dropoffZone: { select: ZONE_VIEW_SELECT },
  pickupDelivery: { select: RIDER_CONTACT_SELECT },
  dropoffDelivery: { select: RIDER_CONTACT_SELECT },
} satisfies Prisma.ShipmentInclude;

export interface PageQuery {
  page?: number;
  limit?: number;
}

export interface SalesQuery extends PageQuery {
  deliveryType?: DeliveryType;
  /** true = también las que nunca se pagaron (BK1 del 04-11) */
  includeUnpaid?: boolean;
}

/** Totales de la tienda por estado del pago, en neto (lo que recibe la tienda). */
export interface SalesSummary {
  currency: 'BOB';
  /** Cobrado y retenido hasta la entrega + 24 h (HELD_IN_ESCROW) */
  inEscrow: string;
  /** Payout pedido al banco, sin confirmar (PROCESSING_PAYOUT) */
  processingPayout: string;
  /** Ya transferido a la tienda (RELEASED_TO_SELLER) */
  released: string;
  /** Retenido por una disputa abierta (DISPUTED) */
  disputed: string;
  /** Cobrado y devuelto al comprador (REFUNDED después de pagar) */
  refunded: string;
  /** Cantidad de órdenes cobradas por estado */
  counts: { inEscrow: number; processingPayout: number; released: number; disputed: number; refunded: number; total: number };
}

const SUMMARY_KEY: Partial<Record<PaymentStatus, keyof SalesSummary['counts']>> = {
  HELD_IN_ESCROW: 'inEscrow',
  PROCESSING_PAYOUT: 'processingPayout',
  RELEASED_TO_SELLER: 'released',
  DISPUTED: 'disputed',
  REFUNDED: 'refunded',
};

/** Paginación de los listados: page 1 y 20 por página por defecto (máx. 100). */
function pageArgs(query?: PageQuery): { skip: number; take: number; page: number } {
  const take = Math.min(Math.max(query?.limit || 20, 1), 100);
  const page = Math.max(query?.page || 1, 1);
  return { skip: (page - 1) * take, take, page };
}

/** Un PaymentIntent sin el QR (para quien no es dueño o ya no puede pagar). */
type IntentRow = Prisma.PaymentIntentGetPayload<{}>;
function publicIntent(intent: IntentRow, withQr: boolean) {
  const { qrCodeUrl, providerRef, ...rest } = intent;
  return withQr ? { ...rest, qrCodeUrl } : rest;
}

export { generateDeliveryCode } from './checkout-settlement.service';

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private prisma: PrismaService,
    private paymentsService: PaymentsService,
    private paymentIntents: PaymentIntentsService,
    private notificationsService: NotificationsService,
    private chatService: ChatService,
    @Inject(forwardRef(() => SupportService))
    private supportService: SupportService,
    private checkoutService: CheckoutService,
    private featuredService: FeaturedService,
    private settlement: CheckoutSettlementService,
    private latePayments: LatePaymentService,
    private subscriptions: SubscriptionsService,
    @Optional() private realtime?: RealtimeHub,
    @Optional() private featuredCredits?: FeaturedCreditsService,
    @Optional() private priorityDispatch?: PriorityDispatchService,
    @Optional() private coins?: CoinsService,
    @Optional() private giftPayouts?: GiftPayoutsService,
    @Optional() private escrow?: EscrowService,
    @Optional() private productCache?: ProductCacheService,
  ) {}

  private async notify(userId: string, title: string, message: string, type: NotificationType, link?: string) {
    try {
      await this.notificationsService.createNotification(userId, title, message, type, link);
    } catch (err) {
      this.logger.error(`Error enviando notificación "${title}" a ${userId}`, err as any);
    }
  }

  /** Compra directa de un producto: mismo flujo que el carrito (un QR, productos + envío). */
  async createOrder(userId: string, dto: CreateOrderDto) {
    return this.checkoutService.checkout(
      userId,
      [{ productId: dto.productId, quantity: dto.quantity, size: dto.size, liveId: dto.liveId }],
      dto.addressId,
      dto.deliveryType,
      { receptionFrom: dto.receptionFrom, receptionTo: dto.receptionTo },
    );
  }

  /** Cotización de "comprar ahora" sin reservar stock ni generar QR. */
  async quoteOrder(userId: string, dto: QuoteOrderDto) {
    return this.checkoutService.quote(
      userId,
      [{ productId: dto.productId, quantity: dto.quantity, size: dto.size, liveId: dto.liveId }],
      dto.addressId,
      dto.deliveryType,
      { receptionFrom: dto.receptionFrom, receptionTo: dto.receptionTo },
    );
  }

  /**
   * Checkout completo por su QR: el intent, sus envíos (con repartidores) y
   * todas sus órdenes. Mismo formato que la respuesta del checkout. Solo el
   * dueño (comprador, o la tienda en un destacado). El QR se incluye mientras
   * se pueda pagar.
   */
  async getPaymentIntentDetail(intentId: string, userId: string) {
    const intent = await this.prisma.paymentIntent.findUnique({
      where: { id: intentId },
      include: {
        buyer: { select: { userId: true } },
        seller: { select: { userId: true } },
        shipments: { include: SHIPMENT_RIDERS_INCLUDE_LOCAL, orderBy: { createdAt: 'asc' } },
        orders: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'asc' },
          include: {
            product: {
              select: {
                id: true,
                title: true,
                imageUrls: true,
                price: true,
                seller: { select: { id: true, storeName: true, logoUrl: true } },
              },
            },
          },
        },
        featuredPlacement: { select: { id: true, target: true, status: true, days: true, startsAt: true, endsAt: true } },
      },
    });
    if (!intent) throw new NotFoundException('Pago no encontrado');
    const ownerId = intent.purpose === PaymentPurpose.CHECKOUT ? intent.buyer?.userId : intent.seller?.userId;
    if (ownerId !== userId) throw new ForbiddenException('Este pago no es tuyo');

    const { buyer, seller, shipments, orders, featuredPlacement, ...row } = intent;
    const payable = row.status === IntentStatus.AWAITING_PAYMENT && row.qrExpiresAt > new Date();
    return {
      paymentIntent: publicIntent(row, payable),
      qrData: payable ? { qrImageBase64: row.qrCodeUrl, expirationDate: row.qrExpiresAt } : null,
      shipments: shipments.map(withRiders),
      orders,
      featuredPlacement: featuredPlacement ?? null,
    };
  }

  /**
   * BK3 del 04-11: el dueño anula un QR que todavía no pagó (compra, destacado
   * o plan). Libera el stock reservado, el cupo del destacado o la suscripción
   * pendiente. Si después entra un pago tardío de este QR, se devuelve.
   */
  async cancelPaymentIntent(intentId: string, userId: string) {
    const intent = await this.prisma.paymentIntent.findUnique({
      where: { id: intentId },
      select: {
        id: true,
        purpose: true,
        status: true,
        buyer: { select: { userId: true } },
        seller: { select: { userId: true } },
      },
    });
    if (!intent) throw new NotFoundException('Pago no encontrado');
    const ownerId = intent.purpose === PaymentPurpose.CHECKOUT ? intent.buyer?.userId : intent.seller?.userId;
    if (ownerId !== userId) throw new ForbiddenException('Este pago no es tuyo');
    if (intent.status !== IntentStatus.AWAITING_PAYMENT) {
      throw new BadRequestException(
        intent.status === IntentStatus.PAID ? 'Este QR ya se pagó: no se puede anular' : 'Este QR ya venció o fue anulado',
      );
    }
    const released = await this.paymentIntents.releaseUnpaid(intentId, 'CANCELLED');
    if (!released) throw new BadRequestException('Este QR ya se pagó o venció mientras lo anulabas');
    this.logger.log(`QR ${intentId} (${intent.purpose}) anulado por su dueño ${userId}`);
    const row = await this.prisma.paymentIntent.findUnique({
      where: { id: intentId },
      select: { id: true, purpose: true, status: true, totalAmount: true, updatedAt: true },
    });
    return { message: 'QR anulado', paymentIntent: row };
  }

  async handleWebhook(webhookDto: WebhookPaymentDto) {
    this.logger.log(`Webhook recibido: ${webhookDto.eventType} para ${webhookDto.transactionId}`);

    if (webhookDto.eventType === 'QR_PAYMENT_COMPLETED' && webhookDto.status === 'EXITO') {
      const transactionId = webhookDto.transactionId;

      // Suscripciones: PaymentIntent SUBSCRIPTION (el flujo viejo SUBSCRIPTION_PENDING se retiró)
      // 2. PaymentIntent (checkout o destacado)
      const intent = await this.prisma.paymentIntent.findUnique({ where: { id: transactionId } });
      if (!intent) {
        this.logger.warn(`PaymentIntent no encontrado: ${transactionId}`);
        return;
      }

      const payment = this.paymentFromWebhook(webhookDto);

      // Recarga de monedas de los lives: se acredita aunque el QR ya hubiera
      // vencido (el dinero entró). CoinsService valida el monto y es idempotente.
      if (intent.purpose === PaymentPurpose.COINS) {
        if (!this.coins) {
          this.logger.error(`Recarga de monedas ${intent.id} sin CoinsService: revisar módulos`);
          return;
        }
        const r = await this.coins.handlePaid(intent.id, { reference: payment.reference, amount: webhookDto.amount?.toString() ?? null, raw: webhookDto });
        if (r !== 'CREDITED') this.logger.warn(`Recarga de monedas ${intent.id}: ${r}`);
        return;
      }

      if (intent.status === IntentStatus.EXPIRED || intent.status === IntentStatus.CANCELLED) {
        // Pago tardío: recupera la compra si se puede, si no devuelve el dinero
        await this.latePayments.handleLatePayment(intent, payment);
        return;
      }
      if (intent.status !== IntentStatus.AWAITING_PAYMENT) {
        this.logger.warn(`PaymentIntent ${intent.id} ya no está esperando pago (${intent.status})`);
        return;
      }

      const webhookAmount = new Prisma.Decimal(webhookDto.amount?.toString() || '0');
      if (!webhookAmount.equals(intent.totalAmount)) {
        this.logger.error(`Discordancia de montos. Intent: ${intent.totalAmount}, Webhook: ${webhookAmount}`);
        return;
      }

      const result =
        intent.purpose === PaymentPurpose.FEATURED
          ? await this.featuredService.handlePaid(intent.id, webhookDto)
          : intent.purpose === PaymentPurpose.SUBSCRIPTION
            ? await this.subscriptions.handlePaid(intent.id, { reference: payment.reference, amount: payment.amount, raw: webhookDto })
            : await this.settlement.confirmPayment(intent.id, payment);

      if (result === 'NOT_AWAITING') {
        // Carrera con el vencimiento: el cron pudo vencer el QR justo entre la
        // lectura y la confirmación. Si quedó vencido/cancelado, se trata como
        // pago tardío (antes el dinero quedaba cobrado sin orden).
        const fresh = await this.prisma.paymentIntent.findUnique({ where: { id: intent.id } });
        if (fresh && (fresh.status === IntentStatus.EXPIRED || fresh.status === IntentStatus.CANCELLED)) {
          await this.latePayments.handleLatePayment(fresh, payment);
        }
      }
      return;
    }

    if (webhookDto.eventType === 'PAYOUT_ACCEPTED' || webhookDto.eventType === 'PAYOUT_REJECTED') {
      // Pago semanal de regalos de lives: "giftpayout-<id>"
      if (this.giftPayouts && (await this.giftPayouts.handleWebhook(webhookDto.transactionId, webhookDto.eventType === 'PAYOUT_ACCEPTED', webhookDto.details as any))) return;
      // transactionId del payout = su clave: "payout-<orderId>" o "payout-<orderId>-r<n>"
      const parsed = parsePayoutKey(webhookDto.transactionId);
      if (!parsed) return;
      const orderId = parsed.orderId;

      const order = await this.prisma.orderTicket.findUnique({
        where: { id: orderId },
        include: { product: { include: { seller: { select: { userId: true } } } } }
      });
      if (!order) return;

      if (webhookDto.eventType === 'PAYOUT_ACCEPTED') {
        let claim = await this.prisma.orderTicket.updateMany({
          where: { id: order.id, paymentStatus: PaymentStatus.PROCESSING_PAYOUT },
          data: { paymentStatus: PaymentStatus.RELEASED_TO_SELLER }
        });
        if (claim.count === 0) {
          // Aceptación tardía de un intento que ya se había dado por fallido: el
          // dinero salió, así que la orden se libera igual (y se evita un reintento
          // que pagaría dos veces).
          claim = await this.prisma.orderTicket.updateMany({
            where: { id: order.id, paymentStatus: PaymentStatus.HELD_IN_ESCROW, payoutFailedAt: { not: null } },
            data: { paymentStatus: PaymentStatus.RELEASED_TO_SELLER, payoutFailedAt: null, payoutFailureCode: null, payoutFailureReason: null }
          });
          if (claim.count > 0) this.logger.warn(`Payout aceptado tarde para la orden ${order.id} (${webhookDto.transactionId}): liberada`);
        }
        if (claim.count === 0) return; // Ya fue procesado
        if (parsed.attempt < (order.payoutAttempt ?? 1)) {
          this.logger.warn(`Payout aceptado de un intento anterior (${webhookDto.transactionId}) de la orden ${order.id}: revisar posible pago duplicado`);
        }

        const initLog = await this.prisma.paymentLog.findFirst({
          where: { orderId: order.id, eventType: 'PAYOUT_INITIATED' },
          orderBy: { createdAt: 'desc' }
        });
        const netAmount = initLog ? initLog.amount : order.totalAmount;
        
        await this.prisma.paymentLog.create({
          data: {
            orderId: order.id,
            eventType: 'PAYOUT_COMPLETED',
            amount: netAmount, // Monto neto registrado
            providerRef: webhookDto.bankReference || webhookDto.transactionId,
            idempotencyKey: `webhook-${webhookDto.transactionId}-${Date.now()}`,
            rawPayload: webhookDto as any
          }
        });
        this.logger.log(`Payout confirmado por el banco para la orden ${order.id}`);

        // Beneficio del plan: 1 destacado gratis cada N ventas concretadas (idempotente por orden)
        try {
          await this.featuredCredits?.onSaleCompleted(order.id);
        } catch (err) {
          this.logger.error(`No se pudo contar la venta ${order.id} para el premio de destacado`, err as any);
        }

        if (order.fulfillmentMode === 'COORDINATED' && order.sellerDeliveredAt && order.buyerConfirmedAt) {
          await this.notify(order.product.seller.userId, 'Venta concluida', 'El pago se liberó a tu cuenta bancaria.', 'ORDER', '/orders/' + orderId);
          return;
        }

        try {
          await this.notificationsService.createNotification(
            order.product.seller.userId,
            'Fondos liberados',
            `El pago de tu pedido ${orderCode(order.id)} fue liberado a tu cuenta bancaria.`,
            'PAYMENT'
          );
        } catch (err) {
          this.logger.error(`Error enviando notificación de fondos liberados para la orden ${order.id}`, err);
        }
      } else if (webhookDto.eventType === 'PAYOUT_REJECTED') {
        // Rechazo de un intento viejo mientras corre uno nuevo: no tocar el actual
        if (parsed.attempt < (order.payoutAttempt ?? 1)) {
          this.logger.warn(`Rechazo de un intento anterior (${webhookDto.transactionId}) de la orden ${order.id}: ignorado`);
          return;
        }
        // Vuelve a retenida MARCADA como fallida: el cron no la reintenta (antes
        // entraba en bucle cada 10 min con la misma clave ya rechazada). Se
        // reintenta con clave nueva cuando la tienda actualiza su cuenta o desde el admin.
        const claim = await this.prisma.orderTicket.updateMany({
          where: { id: order.id, paymentStatus: PaymentStatus.PROCESSING_PAYOUT },
          data: {
            paymentStatus: PaymentStatus.HELD_IN_ESCROW,
            payoutFailedAt: new Date(),
            payoutFailureCode: 'REJECTED',
            payoutFailureReason: String(webhookDto.details?.message ?? webhookDto.details?.reason ?? `Rechazado por el banco (${webhookDto.status ?? 'sin detalle'})`).slice(0, 500),
          }
        });
        if (claim.count === 0) return;

        const initLog = await this.prisma.paymentLog.findFirst({
          where: { orderId: order.id, eventType: 'PAYOUT_INITIATED' },
          orderBy: { createdAt: 'desc' }
        });
        const netAmount = initLog ? initLog.amount : order.totalAmount;

        await this.prisma.paymentLog.create({
          data: {
            orderId: order.id,
            eventType: 'PAYOUT_FAILED',
            amount: netAmount,
            providerRef: webhookDto.bankReference || webhookDto.transactionId,
            idempotencyKey: `webhook-${webhookDto.transactionId}-${Date.now()}`,
            rawPayload: webhookDto as any
          }
        });
        this.logger.error(`Payout RECHAZADO por el banco para la orden ${order.id}`);

        try {
          await this.notificationsService.createNotification(
            order.product.seller.userId,
            'Fallo en depósito de fondos',
            `El intento de transferir los fondos del pedido ${orderCode(order.id)} a tu cuenta falló. Revisa tu información bancaria: al actualizarla se vuelve a intentar.`,
            'PAYMENT'
          );
        } catch (err) {
          this.logger.error(`Error enviando notificación de fallo en depósito para la orden ${order.id}`, err);
        }
      }
    }
  }

  /** Pago de la pasarela en el formato común del motor de pagos. */
  private paymentFromWebhook(webhookDto: WebhookPaymentDto): ReceivedPayment {
    return {
      amount: webhookDto.amount?.toString() || '0',
      reference: webhookDto.bankReference || webhookDto.transactionId,
      logKey: webhookDto.bankReference || `webhook-${webhookDto.transactionId}`,
      source: 'WEBHOOK',
      raw: webhookDto,
    };
  }

  /**
   * Pago confirmado de un checkout (un solo QR): en UNA transacción el intent
   * pasa a PAID y TODAS sus órdenes a HELD_IN_ESCROW (ver CheckoutSettlementService).
   */
  async confirmCheckoutPayment(intentId: string, webhookDto: WebhookPaymentDto) {
    return this.settlement.confirmPayment(intentId, this.paymentFromWebhook(webhookDto));
  }

  /**
   * La tienda (dueño, o encargado con canPrepareOrders) deja la orden lista
   * para que el repartidor la recoja. Cuando todas las órdenes del envío están
   * listas, el envío entra al pool de repartidores de la ciudad de origen.
   */
  async markReady(orderId: string, userId: string) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId, deletedAt: null },
      include: { product: { select: { sellerId: true } }, shipment: true },
    });
    if (!order) throw new NotFoundException('Orden no encontrada');

    const access = await getStoreAccess(this.prisma, userId, order.product.sellerId);
    if (!access) throw new ForbiddenException('No tienes permisos sobre esta orden');
    if (!access.canPrepareOrders) throw new ForbiddenException('No tienes permiso para preparar pedidos');
    if (order.paymentStatus !== PaymentStatus.HELD_IN_ESCROW) {
      throw new BadRequestException('La orden no está pagada o está en disputa');
    }

    if (!order.shipmentId || !order.shipment) throw new BadRequestException('La orden no tiene envío por la app');
    const { shipmentId, shipment } = order;
    const now = new Date();
    const shipmentReady = await this.prisma.$transaction(async (tx) => {
      const res = await tx.orderTicket.updateMany({
        where: { id: orderId, deliveryStatus: DeliveryStatus.AWAITING_STORE, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
        data: { deliveryStatus: DeliveryStatus.READY_FOR_PICKUP, readyAt: now, readyById: userId },
      });
      if (res.count === 0) throw new BadRequestException('La orden ya fue marcada como lista');

      const pending = await tx.orderTicket.count({
        where: {
          shipmentId,
          paymentStatus: PaymentStatus.HELD_IN_ESCROW,
          deliveryStatus: DeliveryStatus.AWAITING_STORE,
        },
      });
      if (pending > 0) return false;

      assertTransition(DeliveryStatus.AWAITING_STORE, DeliveryStatus.READY_FOR_PICKUP, 'SYSTEM', shipment.isIntercity);
      const moved = await tx.shipment.updateMany({
        where: { id: shipmentId, status: DeliveryStatus.AWAITING_STORE },
        data: { status: DeliveryStatus.READY_FOR_PICKUP },
      });
      return moved.count > 0;
    });

    const isPriority = shipment.deliveryType === DeliveryType.PRIORITY;
    // Estándar: la fecha de salida a reparto se recalcula con los turnos desde
    // que quedó listo (BT5 del 05-11: listo a las 17:54 decía «sale hoy»)
    let pickupLabel: string | null = null;
    if (shipmentReady && !isPriority) {
      pickupLabel = await this.refreshEstimatedDispatch(shipmentId, order.product.sellerId, now).catch((err) => {
        this.logger.warn(`No se pudo recalcular la fecha estimada del envío ${shipmentId}: ${(err as Error)?.message ?? err}`);
        return null;
      });
    }
    if (shipmentReady) await emitShipmentUpdated(this.prisma, this.realtime, shipmentId);
    // Prioritario: se despacha ya a la moto libre más cercana en turno (si no hay, queda en cola)
    let dispatched = false;
    if (shipmentReady && isPriority && this.priorityDispatch) {
      dispatched = await this.priorityDispatch
        .dispatch(shipmentId)
        .then((r) => r.assigned)
        .catch((err) => {
          this.logger.error(`No se pudo despachar el prioritario ${shipmentId}`, err as any);
          return false;
        });
    }
    const updated = await this.prisma.orderTicket.findUnique({ where: { id: orderId } });
    return {
      message:
        (!shipmentReady
          ? 'Orden lista. El envío espera que las demás tiendas preparen sus pedidos.'
          : isPriority
            ? dispatched
              ? 'Orden lista. Una moto ya va en camino a recogerla.'
              : 'Orden lista. Se asignará a la primera moto libre en turno.'
            : `Orden lista. Se recogerá en el próximo turno de recojo de tu zona${pickupLabel ? ` (${pickupLabel})` : ''}.`) + ' Pega la etiqueta QR al paquete.',
      order: updated,
      shipmentReadyForPickup: shipmentReady,
    };
  }

  /**
   * Fecha estimada de salida a reparto con los turnos (recojo de la zona de la
   * tienda + reparto de la zona del comprador). Devuelve cuándo se recoge
   * («hoy 11:00», «mañana 09:00», «el lun 9 nov 09:00») o null si la ciudad no tiene turnos.
   */
  private async refreshEstimatedDispatch(shipmentId: string, sellerId: string, now: Date): Promise<string | null> {
    const [shipment, seller] = await Promise.all([
      this.prisma.shipment.findUnique({
        where: { id: shipmentId },
        select: { originZone: true, destZone: true, dropoffZoneId: true, receptionFrom: true, receptionTo: true, isIntercity: true, estimatedDays: true },
      }),
      this.prisma.sellerProfile.findUnique({ where: { id: sellerId }, select: { pickupZoneId: true } }),
    ]);
    if (!shipment) return null;
    const est = await estimateByShifts(
      this.prisma,
      {
        originArea: shipment.originZone,
        destArea: shipment.destZone,
        pickupZoneId: seller?.pickupZoneId ?? null,
        dropoffZoneId: shipment.dropoffZoneId,
        reception: shipment.receptionFrom && shipment.receptionTo ? { from: shipment.receptionFrom, to: shipment.receptionTo } : null,
        isIntercity: shipment.isIntercity,
        estimatedDays: shipment.estimatedDays,
      },
      now,
    );
    if (!est) return null;
    await this.prisma.shipment.update({ where: { id: shipmentId }, data: { estimatedDispatchDate: est.dispatchDate } });
    return `${boliviaDayLabel(est.pickup.date, now)} ${est.pickup.startTime}`;
  }

  private async coordinatedOrder(orderId: string, userId: string, role: 'buyer' | 'seller') {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId, deletedAt: null },
      include: { buyer: { select: { userId: true } }, product: { select: { sellerId: true, seller: { select: { userId: true } } } }, saleOffer: { select: { variantId: true } } },
    });
    if (!order) throw new NotFoundException('Orden no encontrada');
    if (role === 'buyer' ? order.buyer.userId !== userId : !(await getStoreAccess(this.prisma, userId, order.product.sellerId))?.canPrepareOrders) {
      throw new ForbiddenException('No tienes permisos sobre esta orden');
    }
    if (order.fulfillmentMode !== 'COORDINATED') throw new BadRequestException('La orden no tiene entrega coordinada');
    return order;
  }

  private handoffWhere(orderId: string): Prisma.OrderTicketWhereInput {
    return { id: orderId, deletedAt: null, fulfillmentMode: 'COORDINATED', deliveryStatus: 'AWAITING_HANDOFF', paymentStatus: 'HELD_IN_ESCROW' };
  }

  markDelivered(orderId: string, userId: string) {
    return this.confirmHandoff(orderId, userId, 'seller');
  }

  private async confirmHandoff(orderId: string, userId: string, role: 'buyer' | 'seller') {
    const order = await this.coordinatedOrder(orderId, userId, role);
    const field = role === 'buyer' ? 'buyerConfirmedAt' : 'sellerDeliveredAt';
    const { result, confirmed } = await this.prisma.$transaction(async (tx) => {
      const where = this.handoffWhere(orderId);
      const confirmation = await tx.orderTicket.updateMany({
        where: { ...where, [field]: null },
        data: { [field]: new Date() },
      });
      const completed = await tx.orderTicket.updateMany({
        where: { ...where, sellerDeliveredAt: { not: null }, buyerConfirmedAt: { not: null } },
        data: { deliveryStatus: 'DELIVERED' },
      });
      if (completed.count) {
        await finishHandoffChat(tx, order, 'VENTA_CONCLUIDA');
        await this.supportService.closeHandoffReview(tx, orderId, order.buyer.userId);
      }
      const result = await tx.orderTicket.findUniqueOrThrow({ where: { id: orderId }, omit: { unitCost: true, costAmount: true } });
      return { result, confirmed: confirmation.count > 0 };
    });
    if (!result[field] || (result.deliveryStatus !== 'DELIVERED' && result.paymentStatus !== 'HELD_IN_ESCROW')) {
      throw new BadRequestException('La orden no está pendiente de confirmación');
    }
    if (confirmed && result.deliveryStatus === 'AWAITING_HANDOFF') {
      const link = '/orders/' + orderId;
      if (role === 'seller') {
        await this.notify(order.buyer.userId, 'Pedido marcado como entregado', 'La tienda marcó tu pedido como entregado. Confirma que lo recibiste para liberar el pago.', 'ORDER', link);
      } else {
        await this.notify(order.product.seller.userId, 'Recepción confirmada', 'El comprador confirmó que recibió el pedido. Márcalo como entregado para liberar el pago.', 'ORDER', link);
      }
    }
    if (result.deliveryStatus === 'DELIVERED' && result.paymentStatus === 'HELD_IN_ESCROW' && !result.payoutFailedAt) {
      await this.escrow!.releaseNow(orderId, true);
      return this.prisma.orderTicket.findUniqueOrThrow({ where: { id: orderId }, omit: { unitCost: true, costAmount: true } });
    }
    return result;
  }

  async rejectReceipt(orderId: string, userId: string, reason: string) {
    const order = await this.coordinatedOrder(orderId, userId, 'buyer');
    if (order.deliveryStatus !== 'AWAITING_HANDOFF') throw new BadRequestException('La orden no está pendiente de entrega');
    const sanitizedReason = sanitizeText(reason);
    if (sanitizedReason.length < 5 || sanitizedReason.length > 500) throw new BadRequestException('El motivo debe tener entre 5 y 500 caracteres');
    return this.disputeOrder(orderId, userId, sanitizedReason);
  }

  async markNotDelivered(orderId: string, userId: string, reason?: string) {
    const order = await this.coordinatedOrder(orderId, userId, 'seller');
    if (order.paymentStatus === 'REFUNDED' && order.sellerNotDeliveredAt) {
      return { orderId, paymentStatus: order.paymentStatus, refundedAmount: order.totalAmount };
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.orderTicket.updateMany({
        where: { ...this.handoffWhere(orderId), buyerConfirmedAt: null },
        data: { paymentStatus: 'REFUNDED', sellerNotDeliveredAt: new Date(), sellerNotDeliveredReason: reason ? sanitizeText(reason) : null },
      });
      if (!claim.count) {
        const current = await tx.orderTicket.findUniqueOrThrow({ where: { id: orderId } });
        if (current.paymentStatus === 'REFUNDED' && current.sellerNotDeliveredAt) return false;
        throw new BadRequestException('La orden no se puede marcar como no entregada');
      }
      await tx.product.update({ where: { id: order.productId }, data: { stockAvailable: { increment: order.quantity } } });
      if (order.saleOffer?.variantId) {
        await tx.productVariant.update({ where: { id: order.saleOffer.variantId }, data: { stockAvailable: { increment: order.quantity } } });
      }
      await finishHandoffChat(tx, order, 'VENTA_CONCLUIDA');
      await this.supportService.closeHandoffReview(tx, orderId, order.buyer.userId);
      const refundKey = 'not-delivered-' + orderId;
      await tx.paymentLog.create({
        data: { orderId, paymentIntentId: order.paymentIntentId, amount: order.totalAmount, eventType: 'REFUND_COMPLETED', idempotencyKey: refundKey },
      });
      await this.paymentIntents.refund(order.paymentIntentId, order.totalAmount, 'Entrega no realizada', refundKey, tx);
      return true;
    }, { timeout: 30_000 });
    if (updated) {
      await this.productCache?.invalidate([order.productId]);
      await Promise.all([order.buyer.userId, order.product.seller.userId].map((id) =>
        this.notify(id, 'Entrega cancelada', 'Se devolvió el importe de los productos. La tarifa por uso se mantiene.', 'ORDER', '/orders/' + orderId)));
    }
    return { orderId, paymentStatus: PaymentStatus.REFUNDED, refundedAmount: order.totalAmount };
  }

  async requestReview(orderId: string, userId: string) {
    const order = await this.coordinatedOrder(orderId, userId, 'seller');
    const availableAt = order.sellerDeliveredAt && new Date(order.sellerDeliveredAt.getTime() + HANDOFF_REVIEW_DELAY_MS);
    if (!availableAt) throw new BadRequestException('Primero marca la orden como entregada');
    const now = new Date();
    if (availableAt >= now) throw new BadRequestException({ statusCode: 400, message: 'La revisión todavía no está disponible', availableAt: availableAt.toISOString() });
    const ticket = await this.supportService.createHandoffReview(orderId, userId, now);
    await this.notify(order.buyer.userId, 'Entrega en revisión', 'La tienda solicitó a soporte revisar esta entrega.', 'ORDER', '/orders/' + orderId);
    return { orderId, ticketId: ticket.id, reviewRequestedAt: now };
  }

  async getPendingHandoff(userId: string, query: PageQuery & { role: 'buyer' | 'seller' }) {
    const { skip, take, page } = pageArgs(query);
    const store = query.role === 'seller' ? await findStoreForUser(this.prisma, userId) : null;
    const where: Prisma.OrderTicketWhereInput = {
      fulfillmentMode: 'COORDINATED', deliveryStatus: 'AWAITING_HANDOFF', paymentStatus: 'HELD_IN_ESCROW', deletedAt: null,
      ...(query.role === 'buyer' ? { buyer: { userId } } : { product: { sellerId: store?.sellerId ?? '' } }),
    };
    const [total, orders] = await Promise.all([
      this.prisma.orderTicket.count({ where }),
      this.prisma.orderTicket.findMany({
        where, skip, take, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true, productId: true, buyerId: true, sellerDeliveredAt: true, buyerConfirmedAt: true, reviewRequestedAt: true,
          product: { select: { id: true, title: true, imageUrls: true, sellerId: true, seller: { select: { id: true, storeName: true, logoUrl: true } } } },
          buyer: { select: { user: { select: { id: true, displayName: true } } } },
        },
      }),
    ]);
    const chats = orders.length ? await this.prisma.chatSession.findMany({
      where: { OR: orders.map((o) => ({ buyerId: o.buyerId, sellerId: o.product.sellerId, productId: o.productId })) },
      select: { id: true, orderId: true, buyerId: true, sellerId: true, productId: true },
    }) : [];
    return {
      page, limit: take, total,
      data: orders.map(({ buyer, buyerId, productId, product: { seller, ...product }, ...order }) => ({
        ...order,
        product,
        counterpart: query.role === 'buyer' ? seller : buyer.user,
        chatId: chats.find((c) => c.orderId === order.id)?.id
          ?? chats.find((c) => c.buyerId === buyerId && c.sellerId === seller.id && c.productId === productId)?.id ?? null,
        missing: order.sellerDeliveredAt ? 'BUYER' : order.buyerConfirmedAt ? 'SELLER' : 'BOTH',
        canRequestReview: !!store?.canPrepareOrders && !!order.sellerDeliveredAt && !order.buyerConfirmedAt && !order.reviewRequestedAt
          && Date.now() - order.sellerDeliveredAt.getTime() > HANDOFF_REVIEW_DELAY_MS,
      })),
    };
  }

  async confirmReceipt(orderId: string, userId: string) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId, deletedAt: null },
      include: { buyer: true, product: { include: { seller: { select: { userId: true } } } } }
    });

    if (!order) throw new NotFoundException('Orden no encontrada');
    if (order.buyer.userId !== userId) {
      throw new BadRequestException('No tienes permisos');
    }
    if (order.fulfillmentMode === 'COORDINATED') return this.confirmHandoff(orderId, userId, 'buyer');
    if (order.paymentStatus !== PaymentStatus.HELD_IN_ESCROW) {
      throw new BadRequestException('La orden no está en estado retenido (escrow)');
    }
    if (order.deliveryStatus !== DeliveryStatus.DELIVERED) {
      throw new BadRequestException('No puedes confirmar recepción si la orden no ha sido entregada');
    }

    // Adelanta el plazo: el próximo ciclo del cron releaseEscrowFunds libera el pago.
    const pastDate = new Date();
    pastDate.setMinutes(pastDate.getMinutes() - 1);

    const updatedOrder = await this.prisma.orderTicket.update({
      where: { id: orderId },
      data: { confirmationDeadline: pastDate },
    });

    await this.notify(
      order.product.seller.userId,
      'Recepción confirmada',
      `El comprador confirmó la recepción del pedido ${orderCode(order.id)}. Los fondos serán liberados pronto.`,
      'ORDER',
      `/orders/${order.id}`,
    );

    return updatedOrder;
  }

  async getPurchases(userId: string, query?: PageQuery) {
    const buyerProfile = await this.prisma.buyerProfile.findUnique({
      where: { userId, deletedAt: null }
    });
    if (!buyerProfile) throw new BadRequestException('Perfil no encontrado');

    const { skip, take, page } = pageArgs(query);
    const where: Prisma.OrderTicketWhereInput = { buyerId: buyerProfile.id, deletedAt: null };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.orderTicket.count({ where }),
      this.prisma.orderTicket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          product: {
            select: {
              id: true,
              title: true,
              price: true,
              imageUrls: true,
              seller: { select: { id: true, storeName: true, logoUrl: true } },
            },
          },
          shipment: { include: SHIPMENT_RIDERS_INCLUDE_LOCAL },
          paymentIntent: {
            select: { id: true, status: true, itemsAmount: true, deliveryAmount: true, totalAmount: true, qrExpiresAt: true, paidAt: true, createdAt: true },
          },
          review: { select: { id: true, rating: true } },
        },
      }),
    ]);
    const data = rows.map(({ shipment, ...o }) => ({ ...o, shipment: shipment ? withRiders(shipment) : null }));
    return { data, total, page, limit: take };
  }

  /** Ventas de la tienda: la ve el dueño y sus encargados activos. */
  /**
   * Ventas de la tienda. El valor de compra (`unitCost`, `costAmount`) y la
   * ganancia (`profit` = neto − costo) solo se devuelven al DUEÑO; los
   * encargados ven las ventas sin esos campos.
   */
  async getSales(userId: string, query?: SalesQuery) {
    const access = await findStoreForUser(this.prisma, userId);
    if (!access) throw new BadRequestException('No eres vendedor');
    const isOwner = access.role === 'OWNER';

    const { skip, take, page } = pageArgs(query);
    const where: Prisma.OrderTicketWhereInput = {
      product: { sellerId: access.sellerId },
      deletedAt: null,
      ...(query?.deliveryType ? { shipment: { deliveryType: query.deliveryType } } : {}),
      // BK1 del 04-11: un QR que venció o se canceló sin pagar no es una venta
      ...(query?.includeUnpaid ? {} : { paymentIntent: { paidAt: { not: null } } }),
    };
    const seller = await resolveSellerTerms(this.prisma, access.sellerId).catch(() => null);
    // El resumen nunca tumba el listado
    const summaryTask = seller?.canSell === false ? Promise.resolve(null) : this.salesSummary(access.sellerId, seller?.commissionPercentage ?? null).catch((err) => {
      this.logger.warn(`Resumen de ventas de ${access.sellerId}: ${err?.message ?? err}`);
      return null;
    });
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.orderTicket.count({ where }),
      this.prisma.orderTicket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        // unitCost/costAmount están ocultos por defecto (omit global): solo se piden para el dueño
        omit: { unitCost: !isOwner, costAmount: !isOwner },
        include: {
          product: { select: { id: true, title: true, imageUrls: true } },
          buyer: { select: { id: true, user: { select: { email: true, displayName: true, profilePictureUrl: true } } } },
          readyBy: { select: { id: true, email: true, displayName: true } },
          paymentIntent: { select: { status: true, paidAt: true } },
          shipment: {
            select: {
              id: true,
              status: true,
              isIntercity: true,
              deliveryType: true,
              destCity: true,
              destDepartment: true,
              pickupDeliveryId: true,
              estimatedDispatchDate: true,
              createdAt: true,
              pickupDelivery: { select: RIDER_CONTACT_SELECT },
            },
          },
        },
      }),
    ]);
    const currentCommission = seller?.commissionPercentage ?? null;
    const data = rows.map(({ buyer, readyBy, shipment, paymentIntent, ...o }) => {
      const commission = o.commissionPercentage ?? currentCommission;

      const netAmount = netOf(o.totalAmount, commission);
      const { unitCost, costAmount, ...order } = o as typeof o & { unitCost?: Prisma.Decimal | null; costAmount?: Prisma.Decimal | null };
      return {
        ...order,
        // null = nunca se cobró (solo con ?includeUnpaid=true)
        paidAt: paymentIntent?.paidAt ?? null,
        intentStatus: paymentIntent?.status ?? null,
        commissionPercentage: commission,
        netAmount,
        ...(isOwner ? { unitCost: unitCost ?? null, costAmount: costAmount ?? null, profit: profitOf(netAmount, costAmount) } : {}),
        buyer: {
          id: buyer.id,
          displayName: resolveDisplayName(buyer.user),
          profilePictureUrl: buyer.user.profilePictureUrl,
        },
        readyBy: readyBy ? { id: readyBy.id, displayName: resolveDisplayName(readyBy) } : null,
        shipment: shipment ? (({ pickupDelivery, estimatedDispatchDate, ...ship }) => ({
          ...ship,
          // N4 del 19-11: el mismo día y texto que ve el comprador («mañana»)
          estimatedDispatchDate: estimatedDispatchDate ? isoDay(estimatedDispatchDate) : null,
          estimatedDispatchLabel: estimatedDispatchDate ? boliviaDayLabel(estimatedDispatchDate) : null,
          pickupRider: withRiders({ pickupDelivery }).pickupRider,
        }))(shipment) : null,
      };
    });
    return { data, total, page, limit: take, summary: await summaryTask };
  }

  /** Solo los totales de la tienda (para «Mis cobros» sin pedir el listado). */
  async getSalesSummary(userId: string): Promise<SalesSummary> {
    const access = await findStoreForUser(this.prisma, userId);
    if (!access) throw new BadRequestException('No eres vendedor');
    const terms = await assertStoreActive(this.prisma, access.sellerId);
    return this.salesSummary(access.sellerId, terms.commissionPercentage);
  }

  /**
   * BK2 del 04-11: totales calculados en el servidor sobre TODAS las ventas
   * cobradas de la tienda (antes el front sumaba las páginas cargadas y «Mis
   * ventas» y «Mis cobros» no coincidían). Neto por orden redondeado a 2
   * decimales, igual que `netAmount` del listado.
   */
  private async salesSummary(sellerId: string, currentCommission: Prisma.Decimal | number | null): Promise<SalesSummary> {
    const fallback = new Prisma.Decimal(currentCommission ?? 0);
    const rows = await this.prisma.$queryRaw<Array<{ status: PaymentStatus; n: bigint | number; net: Prisma.Decimal | string | null }>>`
      SELECT o."paymentStatus" AS status,
             COUNT(*) AS n,
             SUM(ROUND(o."totalAmount" * (1 - COALESCE(o."commissionPercentage", CAST(${fallback.toString()} AS numeric)) / 100), 2)) AS net
      FROM "OrderTicket" o
      JOIN "Product" p ON p."id" = o."productId"
      JOIN "PaymentIntent" pi ON pi."id" = o."paymentIntentId"
      WHERE p."sellerId" = ${sellerId}
        AND o."deletedAt" IS NULL
        AND pi."paidAt" IS NOT NULL
      GROUP BY o."paymentStatus"`;
    const zero = new Prisma.Decimal(0);
    const amounts: Record<keyof SalesSummary['counts'], Prisma.Decimal> = {
      inEscrow: zero, processingPayout: zero, released: zero, disputed: zero, refunded: zero, total: zero,
    };
    const counts: SalesSummary['counts'] = { inEscrow: 0, processingPayout: 0, released: 0, disputed: 0, refunded: 0, total: 0 };
    for (const r of rows ?? []) {
      const key = SUMMARY_KEY[r.status];
      if (!key) continue;
      amounts[key] = amounts[key].add(new Prisma.Decimal(r.net ?? 0));
      counts[key] += Number(r.n);
      counts.total += Number(r.n);
    }
    const fmt = (d: Prisma.Decimal) => d.toDecimalPlaces(2).toFixed(2);
    return {
      currency: 'BOB',
      inEscrow: fmt(amounts.inEscrow),
      processingPayout: fmt(amounts.processingPayout),
      released: fmt(amounts.released),
      disputed: fmt(amounts.disputed),
      refunded: fmt(amounts.refunded),
      counts,
    };
  }

  async getOrderById(orderId: string, userId: string) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId, deletedAt: null },
      include: {
        product: { include: { seller: { select: ORDER_SELLER_SELECT } } },
        buyer: { select: ORDER_BUYER_SELECT },
        shipment: { include: SHIPMENT_RIDERS_INCLUDE_LOCAL },
        paymentIntent: true,
        readyBy: { select: { id: true, email: true, displayName: true } },
      }
    });

    if (!order) throw new NotFoundException('Orden no encontrada');

    const isBuyer = order.buyer.userId === userId;
    const isStore = !!(await getStoreAccess(this.prisma, userId, order.product.sellerId));
    const isRider =
      order.shipment?.pickupDelivery?.userId === userId || order.shipment?.dropoffDelivery?.userId === userId;

    if (!isBuyer && !isStore && !isRider) {
      // 403 (antes 400). El admin y soporte usan GET /admin/orders/:id
      throw new ForbiddenException('No tienes permisos para ver esta orden');
    }

    const { buyer, readyBy, shipment, paymentIntent, ...rest } = order;
    return {
      ...rest,
      buyer: buyer?.user ? { ...buyer, user: { ...buyer.user, displayName: resolveDisplayName(buyer.user) } } : buyer,
      readyBy: readyBy ? { id: readyBy.id, displayName: resolveDisplayName(readyBy) } : null,
      shipment: shipment ? withRiders(shipment) : shipment,
      // Solo el comprador ve el QR de pago
      paymentIntent: paymentIntent ? publicIntent(paymentIntent, isBuyer) : paymentIntent,
    };
  }

  /** PIN de entrega del envío de una orden. Solo el comprador, y solo si ya pagó. */
  async getDeliveryCode(orderId: string, userId: string) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId, deletedAt: null },
      include: { buyer: { select: { userId: true } }, shipment: true },
    });
    if (!order) throw new NotFoundException('Orden no encontrada');
    if (order.buyer.userId !== userId) throw new ForbiddenException('No tienes permisos');
    if (!order.shipment) throw new BadRequestException('La orden no tiene envío por la app');
    if (!order.shipment.deliveryCodeEnc) throw new BadRequestException('El PIN se genera cuando se confirma el pago');
    return {
      shipmentId: order.shipmentId,
      code: decrypt(order.shipment.deliveryCodeEnc),
      status: order.shipment.status,
    };
  }

  /**
   * El comprador cancela un checkout que todavía no pagó. Como el QR es único,
   * se cancelan TODAS las órdenes de ese pago y vuelve el stock reservado.
   */
  async cancelUnpaidOrder(orderId: string, userId: string) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId, deletedAt: null },
      include: { buyer: { select: { userId: true } } },
    });
    if (!order) throw new NotFoundException('Orden no encontrada');
    if (order.buyer.userId !== userId) throw new BadRequestException('No tienes permisos');

    const released = await this.paymentIntents.releaseUnpaid(order.paymentIntentId, 'CANCELLED');
    if (!released) {
      throw new BadRequestException('Solo se pueden cancelar órdenes que aún no fueron pagadas');
    }
    return this.prisma.orderTicket.findMany({ where: { paymentIntentId: order.paymentIntentId } });
  }

  async disputeOrder(orderId: string, userId: string, reason: string) {
    const ticket = await this.supportService.createTicket({
      entityType: 'ORDER',
      relatedEntityId: orderId,
      reason: reason
    }, userId);

    return { orderId, status: PaymentStatus.DISPUTED, ticketId: ticket.id };
  }
}
