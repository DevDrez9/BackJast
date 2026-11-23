import { SaleOffer } from '@prisma/client';
import { readSetting, settingKeys } from '../config/app-settings';
import { activeChatStage } from '../chat/active-chat';
import { LiveStockEventsService } from '../lives/live-stock-events.service';
import { isDeliveryEnabled } from '../config/delivery-enabled.guard';
import { assignStoreServiceFees, readServiceFeeTiers } from './service-fee.util';
import { ProductCacheService } from '../products/product-cache.service';
import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PaymentProviderException } from '../payments/payment-provider.exception';
import { DeliveryStatus, DeliveryType, FulfillmentMode, LiveStatus, PaymentPurpose, PaymentStatus, Prisma, ProductStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentIntentsService, money } from '../payments/payment-intents.service';
import { OffersService } from '../offers/offers.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ChatService } from '../chat/chat.service';
import { DeliveryPricingService, DeliveryQuote } from '../delivery/delivery-pricing.service';
import { canonicalCity, cityKey, zoneKey } from '../delivery/zones';
import { resolveSize } from '../products/sizes.util';
import { SellerTerms, resolveSellerTerms } from '../plans/commission.util';
import { noSubscriptionMessage } from '../plans/sales-limit.util';
import { isServedArea } from '../delivery/coverage.util';
import { ReceptionWindow, deliverySlot, nextDispatchDate, parseReceptionWindow } from '../delivery/warehouses/route-window.util';
import { estimateByShifts } from '../delivery/shifts/shift-schedule';
import { estimateLeg } from '../delivery/routing/local-routing.provider';
import { toLatLng } from '../delivery/routing/geo.util';
import { ZONE_VIEW_SELECT, contrastText } from '../delivery/delivery-zones/zone.util';
import { MSG_ADDRESS_NEEDS_ZONE } from '../users/addresses/addresses.service';
import { hasPickupLocation, pickupMissingMessage } from '../stores/pickup-location.util';
import { formatBs } from '../common/utils/money-format.util';
import { LivesService } from '../lives/lives.service';

export const MSG_PRIORITY_SINGLE_STORE =
  'El delivery prioritario lleva un solo paquete: solo está disponible cuando todos los productos son de la misma tienda';

export interface CheckoutItemInput {
  productId: string;
  quantity: number;
  /** Talla elegida (clave de product.measurements.sizes). Obligatoria si el producto tiene tallas. */
  size?: string | null;
  /** Compra hecha dentro de un live (19-11): precio del live mientras está EN VIVO. Mismo stock del producto. */
  liveId?: string | null;
}

export const MSG_LIVE_PRODUCT_UNAVAILABLE = 'Este producto ya no está en el catálogo del live';

export const MSG_OWN_PRODUCT = 'No puedes comprar tu propio producto';
export const MSG_ADDRESS_NOT_FOUND = 'Dirección de entrega no encontrada';
export const MSG_ZONE_INACTIVE = 'La zona de tu dirección ya no está disponible: elige otra zona';
export const receptionMismatchMessage = (reception: ReceptionWindow, w: { deliveryWindowStart: string; deliveryWindowEnd: string }) =>
  `Tu horario de recepción (${reception.from}–${reception.to}) no coincide con el reparto de la tarde (${w.deliveryWindowStart}–${w.deliveryWindowEnd}). Cámbialo o elige delivery prioritario`;

/** Horario de recepción elegido en el checkout (si no, el de la dirección). */
export interface CheckoutOptions {
  receptionFrom?: string | null;
  receptionTo?: string | null;
}
export const MSG_CHECKOUT_FAILED = 'Fallo al generar la orden o el código QR. El stock fue liberado.';
export const PAID_STATUSES: PaymentStatus[] = ['RELEASED_TO_SELLER', 'HELD_IN_ESCROW', 'PROCESSING_PAYOUT', 'DISPUTED'];

type ProductWithSeller = Prisma.ProductGetPayload<{ include: { seller: { include: { plan: true } } } }>;

/** Ítem ya validado y con precio calculado. */
interface PricedItem {
  product: ProductWithSeller;
  quantity: number;
  size: string | null;
  unitPrice: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
  offerId: string | null;
  orderId: string;
  /** Valor de compra (capital) del producto al momento del checkout; null si no tiene. */
  unitCost: Prisma.Decimal | null;
  costAmount: Prisma.Decimal | null;
  /** Tarifa de servicio de esta línea: 1 Bs en la primera línea de cada producto, 0 en las demás tallas. */
  serviceFee: Prisma.Decimal;
  /** Live donde se compró (precio del live si está EN VIVO) */
  liveId: string | null;
}

type WarehouseRef = {
  id: string;
  lat: Prisma.Decimal;
  lng: Prisma.Decimal;
  routeWindowStart: string;
  routeCutoff: string;
  deliveryWindowStart: string;
  deliveryWindowEnd: string;
  workDays: number[];
};

interface ShipmentGroup {
  shipmentId: string;
  originDepartment: Prisma.SellerProfileGetPayload<{}>['department'];
  originCity: string;
  originZone: string;
  items: PricedItem[];
  quote: DeliveryQuote;
  /** Estándar: depósito de origen (y de destino si es interciudad). Prioritario: null. */
  originWarehouse: WarehouseRef | null;
  destWarehouse: WarehouseRef | null;
  estimatedDispatchDate: Date | null;
  /** Estándar: día y franja en que se entrega (reparto de la tarde ∩ horario del comprador) */
  estimatedDeliveryDate: Date | null;
  deliveryWindow: ReceptionWindow | null;
  /** Minutos estimados del último tramo hasta el comprador (depósito o tienda → pin) */
  estimatedTravelMinutes: number | null;
  /** Ciudad sin delivery (19-11): llega a la transportadora y el comprador lo recoge ahí */
  carrierPickup: boolean;
}

type BuyerAddress = Prisma.BuyerAddressGetPayload<{ include: { zone: { select: typeof ZONE_VIEW_SELECT & { isActive: true } } } }>;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface QuoteError {
  productId: string;
  size: string | null;
  message: string;
}

function errorMessage(err: unknown): string {
  if (err instanceof BadRequestException || err instanceof NotFoundException) {
    const res = err.getResponse() as any;
    return Array.isArray(res?.message) ? res.message.join(', ') : String(res?.message ?? err.message);
  }
  return 'No se pudo cotizar este producto';
}

/** Totales de envío de una opción de delivery en la cotización. */
export interface DeliveryOption {
  type: DeliveryType;
  available: boolean;
  /** Motivo si no está disponible (p. ej. envío interciudad o ciudad sin tarifa prioritaria). */
  reason: string | null;
  deliveryAmount: Prisma.Decimal | null;
  totalAmount: Prisma.Decimal | null;
}

export const MSG_DELIVERY_DISABLED = 'El envío por la app no está disponible; coordina la entrega con el vendedor';

export function assertDeliveryInput(addressId?: string, deliveryType?: DeliveryType, options: CheckoutOptions = {}) {
  if (!isDeliveryEnabled() && (addressId !== undefined || deliveryType !== undefined || options.receptionFrom !== undefined || options.receptionTo !== undefined)) {
    throw new BadRequestException(MSG_DELIVERY_DISABLED);
  }
}

export async function assertMarketplaceDirectBuy(prisma: PrismaService, items: { liveId?: string | null }[]) {
  if (items.some((item) => !item.liveId) && await readSetting(prisma, settingKeys.marketplaceDirectBuy) !== true) {
    throw new BadRequestException({
      message: 'Las compras del marketplace se coordinan por chat con la tienda',
      code: 'MARKETPLACE_CHAT_ONLY',
    });
  }
}

@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentIntents: PaymentIntentsService,
    private readonly offersService: OffersService,
    private readonly pricing: DeliveryPricingService,
    private readonly notificationsService: NotificationsService,
    private readonly chatService: ChatService,
    private readonly productCache: ProductCacheService,
    @Optional() private readonly lives?: LivesService,
    @Optional() private readonly stockEvents?: LiveStockEventsService,
  ) {}

  async checkout(
    userId: string,
    rawItems: CheckoutItemInput[],
    addressId?: string,
    deliveryType?: DeliveryType,
    options: CheckoutOptions = {},
  ) {
    await assertMarketplaceDirectBuy(this.prisma, rawItems);
    return this.createCheckout(userId, rawItems, addressId, deliveryType, options);
  }

  checkoutSaleOffer(userId: string, offer: SaleOffer, size: string | null) {
    return this.createCheckout(userId, [{ productId: offer.productId, quantity: offer.quantity, size }], undefined, undefined, {}, offer);
  }

  private async createCheckout(
    userId: string,
    rawItems: CheckoutItemInput[],
    addressId?: string,
    deliveryType?: DeliveryType,
    options: CheckoutOptions = {},
    saleOffer?: SaleOffer,
  ) {
    assertDeliveryInput(addressId, deliveryType, options);
    const platformDelivery = !saleOffer && isDeliveryEnabled();
    const fulfillmentMode: FulfillmentMode = platformDelivery ? FulfillmentMode.PLATFORM_DELIVERY : FulfillmentMode.COORDINATED;
    if (platformDelivery && !addressId) throw new BadRequestException(MSG_ADDRESS_NOT_FOUND);
    if (platformDelivery) deliveryType ??= DeliveryType.STANDARD;
    if (!rawItems.length) throw new BadRequestException('No hay productos para comprar');
    const { buyer, address } = await this.loadBuyerAndAddress(userId, addressId);
    const reception = address ? this.resolveReception(address, options) : null;
    const products = await this.loadProducts(rawItems);

    // ---------- validaciones por producto y tienda (estricto: el primer error corta)
    const priced = await this.mergeLines(rawItems.map((raw) => this.validateLine(products, raw, userId, !!saleOffer)));
    this.assertStockByProduct(priced);
    if (saleOffer) {
      const [item] = priced;
      item.unitPrice = saleOffer.unitPrice;
      item.lineTotal = money(item.unitPrice.mul(item.quantity));
      item.costAmount = item.unitCost ? money(item.unitCost.mul(item.quantity)) : null;
      item.serviceFee = saleOffer.serviceFeeAmount;
    } else {
      for (const item of priced) await this.priceItem(item);
      assignStoreServiceFees(priced, await readServiceFeeTiers(this.prisma));
    }

    const terms = await this.loadTerms(priced);
    const limitErrors = await this.salesLimitErrors(priced, terms);
    if (limitErrors.size) throw new BadRequestException([...limitErrors.values()][0]);

    // ---------- agrupar por zona de reparto de origen y cotizar envío (normal o prioritario)
    const { groups, itemsAmount, deliveryAmount, serviceFeeAmount, totalAmount } = address ? await this.buildGroups(priced, address, deliveryType, reception) : this.emptyGroups(priced);
    const destZone = address ? zoneKey(address.department, address.city) : null;
    const orderLines = address
      ? [...groups.values()].flatMap((group) => group.items.map((item) => ({ item, shipmentId: group.shipmentId })))
      : priced.map((item) => ({ item, shipmentId: null }));

    const liveItems = priced.filter((i) => i.liveId).map((i) => ({ liveId: i.liveId!, productId: i.product.id, quantity: i.quantity }));

    // ---------- reservar stock (atómico por producto)
    const reserved: PricedItem[] = [];
    const rollback = async () => {
      try {
        for (const r of reserved) {
          await this.prisma.product.updateMany({
            where: { id: r.product.id },
            data: { stockAvailable: { increment: r.quantity }, stockReserved: { decrement: r.quantity } },
          });
        }
      } finally {
        await this.productCache.invalidate(reserved.map((item) => item.product.id));
      }
    };

    const reserve = async (tx: Prisma.TransactionClient, item: PricedItem) => {
      const res = await tx.product.updateMany({
        where: { id: item.product.id, status: 'ACTIVE', stockAvailable: { gte: item.quantity }, deletedAt: null },
        data: { stockAvailable: { decrement: item.quantity }, stockReserved: { increment: item.quantity } },
      });
      if (res.count === 0) {
        throw new BadRequestException(`Stock agotado o modificado concurrentemente para "${item.product.title}"`);
      }
    };

    if (!saleOffer) {
      try {
        for (const item of priced) {
          await reserve(this.prisma, item);
          reserved.push(item);
        }
      } catch (error) {
        await rollback();
        throw error;
      }
      await this.productCache.invalidate(reserved.map((item) => item.product.id));
    }

    if (liveItems.length) void this.stockEvents?.publish(liveItems);

    // ---------- QR único + persistencia
    const intentId = randomUUID();
    let qr: Awaited<ReturnType<PaymentIntentsService['generateQr']>>;
    let intent: Prisma.PaymentIntentGetPayload<{ include: { shipments: true; orders: { omit: { unitCost: true; costAmount: true; sourceSaleOfferId: true } } } }>;
    try {
      const description = priced.length === 1 ? 'Pago por ' + priced[0].product.title : 'Pago de ' + priced.length + ' productos';
      const deliveryDescription = deliveryType === DeliveryType.PRIORITY ? 'envío prioritario' : 'envío';
      qr = await this.paymentIntents.generateQr(intentId, totalAmount, platformDelivery ? description + ' + ' + deliveryDescription : description);

      intent = await this.prisma.$transaction(async (tx) => {
        if (saleOffer) await reserve(tx, priced[0]);
        for (const item of priced) {
          if (item.offerId) {
            const offer = await tx.offer.findUnique({ where: { id: item.offerId } });
            await this.offersService.applyOfferSale(tx, offer, item.quantity);
          }
        }

        const created = await tx.paymentIntent.create({
          data: {
            id: intentId,
            purpose: PaymentPurpose.CHECKOUT,
            buyerId: buyer.id,
            itemsAmount,
            deliveryAmount,
            serviceFeeAmount,
            totalAmount,
            qrCodeUrl: qr.qrCodeUrl,
            qrExpiresAt: qr.qrExpiresAt,
            shipments: address ? {
              create: [...groups.values()].map((g) => ({
                id: g.shipmentId,
                buyerId: buyer.id,
                isIntercity: g.quote.isIntercity,
                deliveryType: g.quote.deliveryType,
                originDepartment: g.originDepartment!,
                originCity: g.originCity,
                originZone: g.originZone,
                destDepartment: address.department,
                destCity: canonicalCity(address.city),
                destZone: destZone!,
                dropoffZoneId: address.zoneId,
                dropoffReference: address.reference,
                dropoffLat: address.lat,
                dropoffLng: address.lng,
                dropoffPhone: address.phone,
                receptionFrom: reception?.from ?? null,
                receptionTo: reception?.to ?? null,
                deliveryFee: g.quote.deliveryFee,
                intercityFee: g.quote.intercityFee,
                estimatedDays: g.quote.estimatedDays,
                originWarehouseId: g.originWarehouse?.id ?? null,
                destWarehouseId: g.destWarehouse?.id ?? null,
                estimatedDispatchDate: g.estimatedDispatchDate,
                carrierPickup: g.carrierPickup,
              })),
            } : undefined,
            orders: {
              create: orderLines.map<Prisma.OrderTicketUncheckedCreateWithoutPaymentIntentInput>(({ item, shipmentId }) => ({
                id: item.orderId,
                buyerId: buyer.id,
                productId: item.product.id,
                quantity: item.quantity,
                size: item.size,
                ...(saleOffer ? { sourceSaleOfferId: saleOffer.id } : {}),
                commissionPercentage: 0,
                fulfillmentMode,
                serviceFeeAmount: item.serviceFee,
                unitCost: item.unitCost,
                costAmount: item.costAmount,
                totalAmount: item.lineTotal,
                offerId: item.offerId,
                liveId: item.liveId,
                shipmentId,
                deliveryStatus: DeliveryStatus.AWAITING_STORE,
                paymentStatus: PaymentStatus.AWAITING_QR,
              })),
            },
          },
          // El costo (capital) es privado de la tienda: no va en la respuesta al comprador
          include: { shipments: true, orders: { omit: { unitCost: true, costAmount: true, sourceSaleOfferId: true } } },
        });
        if (saleOffer) {
          const orderId = created.orders[0].id;
          const linked = await tx.chatSession.updateMany({
            where: { id: saleOffer.chatSessionId, orderId: null, stage: activeChatStage },
            data: { orderId },
          });
          if (!linked.count) throw new BadRequestException('El chat ya tiene una orden vinculada o está cerrado');
          const claimed = await tx.saleOffer.updateMany({
            where: { id: saleOffer.id, buyerId: buyer.id, status: 'PENDING', expiresAt: { gt: new Date() } },
            data: { status: 'PAYING', orderId },
          });
          if (!claimed.count) throw new BadRequestException('La tarjeta ya no está disponible');
          if (saleOffer.variantId) {
            const stock = await tx.productVariant.updateMany({
              where: { id: saleOffer.variantId, productId: saleOffer.productId, stockAvailable: { gte: saleOffer.quantity } },
              data: { stockAvailable: { decrement: saleOffer.quantity }, stockReserved: { increment: saleOffer.quantity } },
            });
            if (!stock.count) throw new BadRequestException('Stock insuficiente para la variante');
          }
        }
        return created;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      this.logger.error('Fallo en checkout, se libera el stock reservado', error as any);
      await rollback();
      if (liveItems.length) void this.stockEvents?.publish(liveItems);
      if (error instanceof BadRequestException) throw error;
      // La pasarela falló: 502 PAYMENT_PROVIDER_ERROR (el front muestra "el cobro no está disponible").
      if (error instanceof PaymentProviderException) throw error;
      throw new BadRequestException(MSG_CHECKOUT_FAILED);
    }

    await this.paymentIntents.scheduleRelease?.(intent.id, qr.qrExpiresAt);
    if (saleOffer) await this.productCache.invalidate([saleOffer.productId]);

    // ---------- efectos secundarios (nunca revierten el checkout)
    try {
      await this.notificationsService.createNotification(
        userId,
        'Orden creada',
        `Paga ${formatBs(totalAmount)} con el QR antes de que expire.${
          deliveryType === DeliveryType.PRIORITY ? ' Elegiste delivery prioritario.' : ''
        }`,
        'ORDER',
        `/orders/${intent.orders[0].id}`,
      );
    } catch (err) {
      this.logger.error(`Error notificando el checkout ${intent.id}`, err as any);
    }
    for (const item of platformDelivery ? priced : []) {
      try {
        await this.chatService.linkOrderToSession(buyer.id, item.product.sellerId, item.product.id, item.orderId);
      } catch (err) {
        this.logger.error(`Error vinculando la orden ${item.orderId} a su chat`, err as any);
      }
    }

    // Compra en un live: la sala ve el stock nuevo y el aviso de venta
    if (liveItems.length) void this.lives?.onLivePurchase(liveItems);

    return {
      fulfillmentMode,
      paymentIntent: (({ shipments, orders, providerRef, ...pi }) => pi)(intent),
      qrData: qr.raw,
      shipments: intent.shipments.map(({ deliveryCodeEnc, ...s }) => ({ ...s, pickupRider: null, dropoffRider: null })),
      orders: intent.orders,
    };
  }

  /**
   * Cotización SIN reservar stock ni generar QR (pantalla de checkout). No
   * corta en el primer error: cada producto que no se puede comprar va en
   * `errors` y el resto se cotiza igual. `canCheckout` = sin errores.
   */
  async quote(
    userId: string,
    rawItems: CheckoutItemInput[],
    addressId?: string,
    deliveryType?: DeliveryType,
    options: CheckoutOptions = {},
  ) {
    await assertMarketplaceDirectBuy(this.prisma, rawItems);
    assertDeliveryInput(addressId, deliveryType, options);
    const platformDelivery = isDeliveryEnabled();
    const fulfillmentMode: FulfillmentMode = platformDelivery ? FulfillmentMode.PLATFORM_DELIVERY : FulfillmentMode.COORDINATED;
    if (platformDelivery && !addressId) throw new BadRequestException(MSG_ADDRESS_NOT_FOUND);
    if (platformDelivery) deliveryType ??= DeliveryType.STANDARD;
    const { address } = await this.loadBuyerAndAddress(userId, addressId);
    const reception = address ? this.resolveReception(address, options) : null;
    const errors: QuoteError[] = [];
    const products = rawItems.length ? await this.loadProducts(rawItems) : [];

    let lines: PricedItem[] = [];
    for (const raw of rawItems) {
      try {
        lines.push(this.validateLine(products, raw, userId));
      } catch (err) {
        errors.push({ productId: raw.productId, size: raw.size ?? null, message: errorMessage(err) });
      }
    }
    lines = await this.mergeLines(lines);
    const priced: PricedItem[] = [];
    for (const item of lines) {
      try {
        await this.priceItem(item);
        priced.push(item);
      } catch (err) {
        errors.push({ productId: item.product.id, size: item.size, message: errorMessage(err) });
      }
    }

    // Stock total por producto (varias tallas comparten el stock)
    const totals = new Map<string, number>();
    for (const i of priced) totals.set(i.product.id, (totals.get(i.product.id) ?? 0) + i.quantity);
    let valid = priced.filter((i) => {
      if ((totals.get(i.product.id) ?? 0) <= i.product.stockAvailable) return true;
      errors.push({ productId: i.product.id, size: i.size, message: `Stock insuficiente para "${i.product.title}"` });
      return false;
    });

    const terms = await this.loadTerms(valid);
    const limitErrors = await this.salesLimitErrors(valid, terms);
    valid = valid.filter((i) => {
      const msg = limitErrors.get(i.product.sellerId);
      if (!msg) return true;
      errors.push({ productId: i.product.id, size: i.size, message: msg });
      return false;
    });

    // Cotización del envío por ciudad de origen: si una tienda no tiene recojo
    // o no hay tarifa, sus productos van a errors.
    const routable: PricedItem[] = [];
    for (const i of valid) {
      if (!address) {
        routable.push(i);
        continue;
      }
      const s = i.product.seller;
      try {
        await this.pricing.quote(
          { department: s.department!, city: s.city! },
          { department: address.department, city: address.city },
        );
        routable.push(i);
      } catch (err) {
        errors.push({ productId: i.product.id, size: i.size, message: errorMessage(err) });
      }
    }

    // La tarifa de servicio se recalcula sobre lo que efectivamente se puede comprar
    const stores = assignStoreServiceFees(routable, await readServiceFeeTiers(this.prisma));

    // Las dos opciones de delivery se cotizan por separado para el selector del
    // front. Si la elegida no está disponible, se muestran los montos del
    // normal y no se puede pagar hasta cambiar de opción.
    let standard: Awaited<ReturnType<CheckoutService['buildGroups']>> | null = null;
    let standardReason: string | null = null;
    if (address) try {
      standard = await this.buildGroups(routable, address, DeliveryType.STANDARD, reception);
    } catch (err) {
      standardReason = errorMessage(err);
    }
    let priority: Awaited<ReturnType<CheckoutService['buildGroups']>> | null = null;
    let priorityReason: string | null = null;
    if (address && routable.length > 0) {
      try {
        priority = await this.buildGroups(routable, address, DeliveryType.PRIORITY, reception);
      } catch (err) {
        priorityReason = errorMessage(err);
      }
    } else {
      priorityReason = 'No hay productos para enviar';
    }
    const deliveryOptions: DeliveryOption[] = address ? [
      {
        type: DeliveryType.STANDARD,
        available: !!standard,
        reason: standard ? null : standardReason,
        deliveryAmount: standard?.deliveryAmount ?? null,
        totalAmount: standard?.totalAmount ?? null,
      },
      {
        type: DeliveryType.PRIORITY,
        available: !!priority,
        reason: priority ? null : priorityReason,
        deliveryAmount: priority?.deliveryAmount ?? null,
        totalAmount: priority?.totalAmount ?? null,
      },
    ] : [];
    const wantsPriority = deliveryType === DeliveryType.PRIORITY;
    const deliveryError = wantsPriority ? (priority ? null : priorityReason) : standard ? null : standardReason;
    // Si la opción elegida no está disponible se muestran los montos de la otra (o vacío)
    const chosen = (wantsPriority ? priority ?? standard : standard ?? priority) ?? this.emptyGroups(routable);
    const shownType = chosen === priority && priority ? DeliveryType.PRIORITY : DeliveryType.STANDARD;
    const { groups, itemsAmount, deliveryAmount, serviceFeeAmount, totalAmount } = chosen;
    return {
      currency: 'BOB',
      fulfillmentMode,
      deliveryType: address ? shownType : null,
      deliveryError: address ? deliveryError : null,
      deliveryOptions,
      itemsAmount,
      deliveryAmount,
      serviceFeeAmount,
      stores,
      totalAmount,
      dropoffZone: address?.zone ? { id: address.zone.id, name: address.zone.name, code: address.zone.code, color: address.zone.color, textColor: contrastText(address.zone.color) } : null,
      reception,
      shipments: [...groups.values()].map((g) => ({
        deliveryType: g.quote.deliveryType,
        originDepartment: g.originDepartment,
        originCity: g.originCity,
        originZone: g.originZone,
        destDepartment: address!.department,
        destCity: canonicalCity(address!.city),
        isIntercity: g.quote.isIntercity,
        // 19-11: ciudad sin delivery → se recoge en la oficina de la transportadora
        carrierPickup: g.carrierPickup,
        deliveryMode: g.carrierPickup ? 'CARRIER_PICKUP' : g.quote.deliveryType === DeliveryType.PRIORITY ? 'PRIORITY' : 'HOME',
        deliveryFee: g.quote.deliveryFee,
        intercityFee: g.quote.intercityFee,
        totalFee: g.quote.total,
        estimatedDays: g.quote.estimatedDays,
        // Estándar: día en que se recoge (mañana, corte 13:00) y sale a reparto. Prioritario: null (sale apenas la tienda lo deja listo)
        estimatedDispatchDate: g.estimatedDispatchDate ? g.estimatedDispatchDate.toISOString().slice(0, 10) : null,
        // Estándar: día y franja de entrega (reparto de la tarde recortado al horario del comprador)
        estimatedDeliveryDate: g.estimatedDeliveryDate ? g.estimatedDeliveryDate.toISOString().slice(0, 10) : null,
        deliveryWindow: g.deliveryWindow,
        // Recorrido estimado del último tramo (depósito o tienda → comprador), en minutos
        estimatedTravelMinutes: g.estimatedTravelMinutes,
        warehouseId: g.originWarehouse?.id ?? null,
        sellerIds: [...new Set(g.items.map((i) => i.product.sellerId))],
        productIds: [...new Set(g.items.map((i) => i.product.id))],
      })),
      items: routable.map((i) => ({
        productId: i.product.id,
        sellerId: i.product.sellerId,
        storeName: i.product.seller.storeName,
        title: i.product.title,
        imageUrl: i.product.imageUrls?.[0] ?? null,
        size: i.size,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        lineTotal: i.lineTotal,
        serviceFee: i.serviceFee,
        offerId: i.offerId,
        liveId: i.liveId,
      })),
      errors,
      canCheckout: errors.length === 0 && routable.length > 0 && (!address || !deliveryError),
    };
  }

  // ------------------------------------------------------------------ helpers

  private async loadBuyerAndAddress(userId: string, addressId?: string): Promise<{ buyer: { id: string }; address: BuyerAddress | null }> {
    const buyer = await this.prisma.buyerProfile.findUnique({ where: { userId } });
    if (!buyer || buyer.deletedAt) throw new BadRequestException('Perfil de comprador no encontrado');

    if (!addressId) return { buyer, address: null };
    const address = await this.prisma.buyerAddress.findUnique({
      where: { id: addressId },
      include: { zone: { select: { ...ZONE_VIEW_SELECT, isActive: true } } },
    });
    if (!address || address.deletedAt || address.buyerId !== buyer.id) throw new BadRequestException(MSG_ADDRESS_NOT_FOUND);
    // 19-11: en una ciudad sin delivery la dirección va sin zona ni pin (recoge en la transportadora)
    if (!(await isServedArea(this.prisma, address.department, address.city))) return { buyer, address };
    // Sin dirección escrita: hace falta zona + pin (las direcciones viejas se completan)
    if (!address.zoneId || !address.zone || address.lat == null || address.lng == null) throw new BadRequestException(MSG_ADDRESS_NEEDS_ZONE);
    if (!address.zone.isActive) throw new BadRequestException(MSG_ZONE_INACTIVE);
    return { buyer, address };
  }

  /** Horario de recepción: el del checkout si se envía, si no el de la dirección. */
  private resolveReception(address: BuyerAddress, options: CheckoutOptions): ReceptionWindow | null {
    const override = options.receptionFrom !== undefined || options.receptionTo !== undefined;
    try {
      return override
        ? parseReceptionWindow(options.receptionFrom, options.receptionTo)
        : parseReceptionWindow(address.receptionFrom, address.receptionTo);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
  }

  private loadProducts(rawItems: CheckoutItemInput[]) {
    return this.prisma.product.findMany({
      where: { id: { in: [...new Set(rawItems.map((i) => i.productId))] } },
      include: { seller: { include: { plan: true } } },
      // costPrice está oculto por defecto (omit global): aquí se necesita para guardar el costo de la venta
      omit: { costPrice: false },
    });
  }

  /** Valida un ítem (producto, tienda, recojo, talla) sin precio todavía. */
  private validateLine(products: ProductWithSeller[], raw: CheckoutItemInput, userId: string, fromSaleOffer = false): PricedItem {
    const product = products.find((p) => p.id === raw.productId);
    if (!product || product.deletedAt) throw new NotFoundException('Producto no encontrado');
    if (product.status !== ProductStatus.ACTIVE) throw new BadRequestException(`"${product.title}" no está disponible para compra`);
    const seller = product.seller;
    if (seller.deletedAt) throw new BadRequestException(`La tienda de "${product.title}" ya no está disponible`);
    if (seller.userId === userId) throw new BadRequestException(MSG_OWN_PRODUCT);
    if (!fromSaleOffer && isDeliveryEnabled() && !hasPickupLocation(seller)) {
      throw new BadRequestException(pickupMissingMessage(seller.storeName));
    }
    const size = fromSaleOffer ? raw.size ?? null : resolveSize(product, raw.size);
    if (product.stockAvailable < raw.quantity) throw new BadRequestException(`Stock insuficiente para "${product.title}"`);
    return {
      product,
      quantity: raw.quantity,
      size,
      unitPrice: new Prisma.Decimal(0),
      lineTotal: new Prisma.Decimal(0),
      offerId: null,
      orderId: randomUUID(),
      unitCost: product.costPrice == null ? null : new Prisma.Decimal(product.costPrice),
      costAmount: null,
      serviceFee: new Prisma.Decimal(0),
      liveId: raw.liveId ?? null,
    };
  }

  /** Fusiona líneas del mismo producto y talla (una orden por producto+talla). */
  private async mergeLines(lines: PricedItem[]): Promise<PricedItem[]> {
    const merged = new Map<string, PricedItem>();
    for (const l of lines) {
      const key = `${l.product.id}|${l.size ?? ''}|${l.liveId ?? ''}`;
      const prev = merged.get(key);
      if (prev) prev.quantity += l.quantity;
      else merged.set(key, { ...l });
    }
    return [...merged.values()];
  }

  /** Precio efectivo con la oferta activa. */
  private async priceItem(item: PricedItem) {
    const offer = await this.offersService.getActiveOfferForProduct(item.product.id);
    item.unitPrice = money(offer ? this.offersService.computeEffectivePrice({ price: item.product.price }, offer) : item.product.price);
    item.offerId = offer?.id ?? null;
    if (item.liveId) {
      // Compra en un live: el producto tiene que seguir en su catálogo. El precio
      // del live solo vale mientras está EN VIVO (y nunca sube el precio normal / de oferta).
      const lp = await this.prisma.liveProduct.findFirst({
        where: { liveId: item.liveId, productId: item.product.id, isActive: true },
        select: { livePrice: true, live: { select: { status: true, sellerId: true } } },
      });
      if (!lp || lp.live.sellerId !== item.product.sellerId) throw new BadRequestException(MSG_LIVE_PRODUCT_UNAVAILABLE);
      if (lp.live.status === LiveStatus.LIVE && lp.livePrice != null && new Prisma.Decimal(lp.livePrice).lt(item.unitPrice)) {
        item.unitPrice = money(lp.livePrice);
        item.offerId = null;
      }
    }
    item.lineTotal = money(item.unitPrice.mul(item.quantity));
    item.costAmount = item.unitCost ? money(item.unitCost.mul(item.quantity)) : null;
  }

  /** El stock es único por producto: varias tallas del mismo producto suman. */
  private assertStockByProduct(items: PricedItem[]) {
    const totals = new Map<string, number>();
    for (const i of items) totals.set(i.product.id, (totals.get(i.product.id) ?? 0) + i.quantity);
    for (const i of items) {
      if ((totals.get(i.product.id) ?? 0) > i.product.stockAvailable) {
        throw new BadRequestException(`Stock insuficiente para "${i.product.title}"`);
      }
    }
  }

  /** Depósito activo de una zona (el más antiguo si hay varios). */
  private async warehouseFor(zone: string, cache: Map<string, WarehouseRef | null>): Promise<WarehouseRef | null> {
    if (cache.has(zone)) return cache.get(zone)!;
    const w = await this.prisma.warehouse.findFirst({
      where: { zone, isActive: true },
      orderBy: { createdAt: 'asc' },
      select: { id: true, lat: true, lng: true, routeWindowStart: true, routeCutoff: true, deliveryWindowStart: true, deliveryWindowEnd: true, workDays: true },
    });
    cache.set(zone, w ?? null);
    return w ?? null;
  }

  /** Totales en cero (cotización sin productos ruteables). */
  private emptyGroups(priced: PricedItem[]) {
    const zero = new Prisma.Decimal(0);
    const itemsAmount = money(priced.reduce((acc, i) => acc.add(i.lineTotal), zero));
    const serviceFeeAmount = money(priced.reduce((acc, i) => acc.add(i.serviceFee), zero));
    return { groups: new Map<string, ShipmentGroup>(), itemsAmount, deliveryAmount: zero, serviceFeeAmount, totalAmount: money(itemsAmount.add(serviceFeeAmount)) };
  }

  /**
   * Agrupa por zona de reparto de origen (La Paz y El Alto son la misma zona,
   * ver delivery/zones.ts) y cotiza cada envío con el tipo de delivery elegido
   * (todos los envíos del checkout usan el mismo). Lanza si falta una tarifa o
   * si el tipo elegido no aplica:
   * - ESTÁNDAR: todo pasa por el depósito de la zona de origen (y el de destino
   *   si es interciudad); sin depósito no se puede enviar.
   * - PRIORITARIO: solo local, y un solo paquete (todos los productos de una
   *   sola tienda); va directo tienda → comprador, sin depósito.
   */
  private async buildGroups(
    priced: PricedItem[],
    address: BuyerAddress,
    deliveryType: DeliveryType = DeliveryType.STANDARD,
    reception: ReceptionWindow | null = null,
  ) {
    if (deliveryType === DeliveryType.PRIORITY && new Set(priced.map((i) => i.product.sellerId)).size > 1) {
      throw new BadRequestException(MSG_PRIORITY_SINGLE_STORE);
    }
    const groups = new Map<string, ShipmentGroup>();
    const quotes = new Map<string, DeliveryQuote>(); // una cotización por ciudad de origen
    const warehouses = new Map<string, WarehouseRef | null>();
    const destZone = zoneKey(address.department, address.city);
    const now = new Date();
    for (const item of priced) {
      const s = item.product.seller;
      const key = zoneKey(s.department, s.city);
      const quoteKey = `${s.department}|${cityKey(s.city)}`;
      let quote = quotes.get(quoteKey);
      if (!quote) {
        quote = await this.pricing.quote(
          { department: s.department!, city: s.city!, zoneId: (s as { pickupZoneId?: string | null }).pickupZoneId ?? null },
          { department: address.department, city: address.city },
          deliveryType,
        );
        quotes.set(quoteKey, quote);
      }
      const group = groups.get(key);
      if (!group) {
        let originWarehouse: WarehouseRef | null = null;
        let destWarehouse: WarehouseRef | null = null;
        let carrierPickup = false;
        if (deliveryType === DeliveryType.STANDARD) {
          originWarehouse = await this.warehouseFor(key, warehouses);
          if (!originWarehouse) {
            throw new BadRequestException(`Todavía no hay depósito en ${canonicalCity(s.city!)}: el delivery estándar no está disponible para la tienda ${s.storeName}`);
          }
          if (quote.isIntercity) {
            destWarehouse = await this.warehouseFor(destZone, warehouses);
            if (!destWarehouse) {
              // 19-11: ciudad sin delivery → envío a la ciudad, se recoge en la
              // oficina de la transportadora (sin delivery extra en destino)
              carrierPickup = true;
              quote = await this.pricing.quote(
                { department: s.department!, city: s.city!, zoneId: (s as { pickupZoneId?: string | null }).pickupZoneId ?? null },
                { department: address.department, city: address.city },
                deliveryType,
                { carrierPickup: true },
              );
              quotes.set(quoteKey, quote);
            }
          }
        }
        // Estándar: se recoge en la mañana y se reparte en la tarde, dentro del
        // horario de recepción del comprador (si no coinciden, no se puede).
        let deliveryWindow: ReceptionWindow | null = null;
        let estimatedDeliveryDate: Date | null = null;
        let estimatedDispatchDate = originWarehouse ? nextDispatchDate(originWarehouse, now) : null;
        const lastMile = deliveryType === DeliveryType.STANDARD ? (quote.isIntercity ? destWarehouse : originWarehouse) : null;
        if (carrierPickup && estimatedDispatchDate) {
          // Sale del depósito de origen y llega a la oficina de la transportadora en los días del envío
          estimatedDeliveryDate = new Date(estimatedDispatchDate.getTime() + Math.max(1, quote.estimatedDays) * DAY_MS);
        } else if (lastMile && estimatedDispatchDate) {
          // Con turnos cargados: próximo recojo de la zona de la tienda y próximo
          // reparto de la zona del comprador (BT5 del 05-11). Sin turnos: horario del depósito.
          const byShift = await estimateByShifts(
            this.prisma,
            {
              originArea: key,
              destArea: destZone,
              pickupZoneId: (s as { pickupZoneId?: string | null }).pickupZoneId ?? null,
              dropoffZoneId: address.zoneId,
              reception,
              isIntercity: quote.isIntercity,
              estimatedDays: quote.estimatedDays,
            },
            now,
          );
          if (byShift) {
            estimatedDispatchDate = byShift.dispatchDate;
            estimatedDeliveryDate = byShift.deliveryDate;
            deliveryWindow = byShift.deliveryWindow;
          } else {
            deliveryWindow = deliverySlot(lastMile, reception);
            if (!deliveryWindow) throw new BadRequestException(receptionMismatchMessage(reception!, lastMile));
            estimatedDeliveryDate = quote.isIntercity
              ? nextDispatchDate(lastMile, new Date(estimatedDispatchDate.getTime() + Math.max(1, quote.estimatedDays) * DAY_MS + 8 * 60 * 60 * 1000))
              : estimatedDispatchDate;
          }
        }
        const buyerPos = toLatLng(address.lat, address.lng);
        const fromPos = lastMile ? toLatLng(lastMile.lat, lastMile.lng) : toLatLng(s.pickupLat, s.pickupLng);
        const estimatedTravelMinutes = buyerPos && fromPos ? Math.max(1, Math.round(estimateLeg(fromPos, buyerPos).durationS / 60)) : null;
        groups.set(key, {
          shipmentId: randomUUID(),
          originDepartment: s.department,
          originCity: canonicalCity(s.city!),
          originZone: key,
          items: [item],
          quote,
          originWarehouse,
          destWarehouse,
          estimatedDispatchDate,
          estimatedDeliveryDate,
          deliveryWindow,
          estimatedTravelMinutes: carrierPickup ? null : estimatedTravelMinutes,
          carrierPickup,
        });
        continue;
      }
      group.items.push(item);
      // Varias tiendas de la misma zona comparten un envío: se cobra la tarifa
      // más alta entre sus ciudades (p. ej. una tienda en La Paz y otra en El Alto).
      if (quote.total.gt(group.quote.total)) group.quote = quote;
    }

    const zero = new Prisma.Decimal(0);
    const itemsAmount = money(priced.reduce((acc, i) => acc.add(i.lineTotal), zero));
    const deliveryAmount = money([...groups.values()].reduce((acc, g) => acc.add(g.quote.total), zero));
    const serviceFeeAmount = money(priced.reduce((acc, i) => acc.add(i.serviceFee), zero));
    const totalAmount = money(itemsAmount.add(deliveryAmount).add(serviceFeeAmount));
    return { groups, itemsAmount, deliveryAmount, serviceFeeAmount, totalAmount };
  }

  /** Condiciones vigentes (comisión, límites) de cada tienda del checkout. */
  private async loadTerms(items: PricedItem[]): Promise<Map<string, SellerTerms>> {
    const terms = new Map<string, SellerTerms>();
    for (const sellerId of new Set(items.map((i) => i.product.sellerId))) {
      terms.set(sellerId, await resolveSellerTerms(this.prisma, sellerId));
    }
    return terms;
  }

  /**
   * Límite de ventas mensuales del plan de cada tienda (contando este
   * checkout: una venta por línea). Devuelve sellerId → mensaje de error.
   */
  private async salesLimitErrors(items: PricedItem[], terms: Map<string, SellerTerms>): Promise<Map<string, string>> {
    const perSeller = new Map<string, number>();
    for (const i of items) perSeller.set(i.product.sellerId, (perSeller.get(i.product.sellerId) ?? 0) + 1);

    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const errors = new Map<string, string>();
    for (const [sellerId, newSales] of perSeller) {
      const seller = items.find((i) => i.product.sellerId === sellerId)!.product.seller;
      // 19-11: sin suscripción vigente la tienda no vende
      if (terms.get(sellerId)?.canSell === false) {
        errors.set(sellerId, noSubscriptionMessage(seller.storeName));
        continue;
      }
      const limit = terms.get(sellerId)?.salesLimitPerPeriod ?? null;
      if (limit === null) continue; // plan sin límite
      const salesCount = await this.prisma.orderTicket.count({
        where: {
          product: { sellerId },
          paymentStatus: { in: PAID_STATUSES },
          createdAt: { gte: startOfMonth },
          deletedAt: null,
        },
      });
      if (salesCount + newSales > limit) {
        errors.set(sellerId, `La tienda ${seller.storeName} superó su límite de ventas para este período`);
      }
    }
    return errors;
  }
}
