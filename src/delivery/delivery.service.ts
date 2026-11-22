import { ZONE_VIEW_SELECT } from './delivery-zones/zone.util';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { CustodyEventType, DeliveryStatus, DeliveryType, HandoffMethod, PaymentStatus, Prisma, RiderType } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { decrypt } from '../utils/encryption.util';
import { MAX_DELIVERY_CODE_ATTEMPTS, assertTransition, confirmationDeadlineFrom } from './shipment-state';
import { zoneKey } from './zones';
import { DeliverShipmentDto, DispatchShipmentDto, FailShipmentDto } from './dto/delivery-actions.dto';
import { SHIPMENT_RIDERS_INCLUDE, withRiders } from './rider-contact.util';
import { resolveDisplayName } from '../users/display-name.util';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { emitShipmentUpdated } from '../common/realtime/realtime-events';
import { RunsService } from './runs/runs.service';
import { CustodyService } from './custody/custody.service';
import { TICKET_REASON_PREFIX } from '../support/ticket-origin.util';
import { orderCode } from '../common/utils/display-code.util';

/** Lo que ve el repartidor de cada orden del envío (dónde recoger y qué). */
const SHIPMENT_INCLUDE = {
  orders: {
    where: { paymentStatus: { not: PaymentStatus.AWAITING_QR } },
    select: {
      id: true,
      quantity: true,
      size: true,
      deliveryStatus: true,
      paymentStatus: true,
      readyAt: true,
      pickedUpAt: true,
      product: {
        select: {
          id: true,
          title: true,
          imageUrls: true,
          seller: {
            select: {
              id: true,
              storeName: true,
              department: true,
              city: true,
              pickupZone: { select: ZONE_VIEW_SELECT },
              pickupReference: true,
              pickupLat: true,
              pickupLng: true,
              pickupPhone: true,
              pickupHours: true,
            },
          },
        },
      },
    },
  },
  ...SHIPMENT_RIDERS_INCLUDE,
  dropoffZone: { select: ZONE_VIEW_SELECT },
  buyer: { select: { user: { select: { email: true, displayName: true } } } },
} satisfies Prisma.ShipmentInclude;

type RiderShipmentRow = Prisma.ShipmentGetPayload<{ include: typeof SHIPMENT_INCLUDE }>;

/**
 * Envío tal como lo ve el repartidor (RiderShipmentDto): sin el PIN, con los
 * repartidores, el nombre del comprador y `leg`. En el pool (`pool=true`) la
 * dirección del comprador va en null: se ve recién al tomar el envío.
 */
export function riderShipment(s: RiderShipmentRow, opts: { pool?: boolean } = {}) {
  const { buyer, ...rest } = withRiders(s);
  // `leg` solo tiene valor en el pool (PICKUP = recoger en tiendas, DROPOFF = entregar un interciudad que llegó)
  const base = { ...rest, leg: null as 'PICKUP' | 'DROPOFF' | null, buyerName: resolveDisplayName(buyer?.user) as string | null };
  if (!opts.pool) return base;
  return {
    ...base,
    dropoffReference: null,
    dropoffLat: null,
    dropoffLng: null,
    dropoffPhone: null,
    buyerName: null,
  };
}

@Injectable()
export class DeliveryService {
  private readonly logger = new Logger(DeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly runs: RunsService,
    private readonly custody: CustodyService,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  /** Envío actualizado en el formato del repartidor (RiderShipmentDto). */
  private async loadRiderShipment(shipmentId: string) {
    const s = await this.prisma.shipment.findUnique({ where: { id: shipmentId }, include: SHIPMENT_INCLUDE });
    if (!s) throw new NotFoundException('Envío no encontrado');
    return riderShipment(s);
  }

  /** Respuesta de las acciones: el envío actualizado + mensaje, y avisa por socket. */
  private async actionResult<E extends object = object>(shipmentId: string, message: string, extra?: E) {
    await emitShipmentUpdated(this.prisma, this.realtime, shipmentId);
    // La acción ya se aplicó: si releer el envío falla, igual se responde el mensaje
    const shipment = await this.loadRiderShipment(shipmentId).catch(() => null);
    return { ...(shipment ?? {}), ...(extra ?? ({} as E)), message } as NonNullable<typeof shipment> & E & { message: string };
  }

  private async notify(userId: string, title: string, message: string, link?: string) {
    try {
      await this.notifications.createNotification(userId, title, message, 'ORDER', link);
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}: ${title}`, err as any);
    }
  }

  /** Perfil del repartidor que hace la acción: debe existir, estar verificado y activo. */
  async getActiveProfile(userId: string) {
    const profile = await this.prisma.deliveryProfile.findUnique({ where: { userId } });
    if (!profile || profile.deletedAt) throw new ForbiddenException('No eres repartidor');
    if (!profile.isVerified) throw new ForbiddenException('Tu cuenta de repartidor aún no está verificada');
    if (!profile.isActive) throw new ForbiddenException('Tu cuenta de repartidor está inactiva');
    return profile;
  }

  /** Envíos asignados al repartidor (como repartidor de origen o de destino). */
  async listMine(userId: string, status?: DeliveryStatus) {
    const profile = await this.getActiveProfile(userId);
    const shipments = await this.prisma.shipment.findMany({
      where: {
        OR: [{ pickupDeliveryId: profile.id }, { dropoffDeliveryId: profile.id }],
        ...(status ? { status } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      include: SHIPMENT_INCLUDE,
    });
    return shipments.map((s) => riderShipment(s));
  }

  async getShipment(userId: string, shipmentId: string) {
    const profile = await this.getActiveProfile(userId);
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId }, include: SHIPMENT_INCLUDE });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    if (shipment.pickupDeliveryId !== profile.id && shipment.dropoffDeliveryId !== profile.id) {
      throw new ForbiddenException('Este envío no está asignado a ti');
    }
    return riderShipment(shipment);
  }

  /**
   * Asigna un envío PRIORITARIO listo para recoger a una moto (lo llama el
   * despachador automático: el repartidor no elige). Reclamo atómico: devuelve
   * false si el envío ya no estaba libre.
   */
  async assignPriority(shipmentId: string, profileId: string): Promise<boolean> {
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment || shipment.status !== DeliveryStatus.READY_FOR_PICKUP || shipment.pickupDeliveryId) return false;
    if (shipment.deliveryType !== DeliveryType.PRIORITY) return false;
    assertTransition(shipment.status, DeliveryStatus.ASSIGNED, 'ADMIN', shipment.isIntercity);
    const now = new Date();
    const assigned = await this.prisma.$transaction(async (tx) => {
      const res = await tx.shipment.updateMany({
        where: { id: shipmentId, status: DeliveryStatus.READY_FOR_PICKUP, pickupDeliveryId: null },
        data: {
          status: DeliveryStatus.ASSIGNED,
          pickupDeliveryId: profileId,
          // El prioritario es local: la misma moto entrega al comprador
          dropoffDeliveryId: profileId,
          assignedAt: now,
        },
      });
      if (res.count === 0) return false;
      await tx.orderTicket.updateMany({
        where: { shipmentId, deliveryStatus: DeliveryStatus.READY_FOR_PICKUP },
        data: { deliveryStatus: DeliveryStatus.ASSIGNED },
      });
      return true;
    }, { maxWait: 10_000, timeout: 20_000 }); // log del 19-11: al arrancar, con la base cargada, la transacción venció a los 5 s
    if (!assigned) return false;
    // Ruta tienda → comprador para rastreo, ETA y avisos de llegada (best-effort)
    await this.runs.createPriorityRun(shipmentId, profileId).catch((err) => this.logger.error(`No se pudo crear la ruta del envío ${shipmentId}`, err as any));
    await this.notifyBuyer(shipmentId, 'Repartidor asignado', 'Una moto va a recoger tu pedido.');
    await emitShipmentUpdated(this.prisma, this.realtime, shipmentId);
    return true;
  }

  /**
   * El repartidor recoge una orden en su tienda (botón manual; con QR se usa
   * POST /handoffs/scan). Estándar con depósito: el recojo es parte de su
   * ruta (RunsService.pickupPackage).
   */
  async pickupOrder(userId: string, orderId: string) {
    const profile = await this.getActiveProfile(userId);
    const ref = await this.prisma.orderTicket.findUnique({ where: { id: orderId }, select: { pickupStopId: true } });
    if (ref?.pickupStopId) {
      const res = await this.runs.pickupPackage(profile.id, userId, orderId, HandoffMethod.MANUAL);
      return { ...res, shipmentPickedUp: false };
    }
    return this.pickupPriorityOrder(profile, userId, orderId, HandoffMethod.MANUAL);
  }

  /** Recojo directo (prioritario o envío viejo sin depósito). Lo usan el botón y el escaneo QR. */
  async pickupPriorityOrder(
    profile: { id: string },
    userId: string,
    orderId: string,
    method: HandoffMethod,
    coords: { lat?: number | null; lng?: number | null } = {},
  ) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      include: { shipment: true, product: { select: { title: true, seller: { select: { userId: true } } } } },
    });
    if (!order) throw new NotFoundException('Orden no encontrada');
    if (!order.shipmentId || !order.shipment) throw new BadRequestException('La orden no tiene envío por la app');
    const { shipmentId, shipment } = order;
    if (shipment.pickupDeliveryId !== profile.id) throw new ForbiddenException('Este envío no está asignado a ti');
    if (shipment.status !== DeliveryStatus.ASSIGNED) {
      throw new BadRequestException('El envío no está en etapa de recojo');
    }
    if (order.paymentStatus !== PaymentStatus.HELD_IN_ESCROW) {
      throw new BadRequestException('La orden no está pagada o está en disputa');
    }

    const now = new Date();
    const shipmentPicked = await this.prisma.$transaction(async (tx) => {
      const res = await tx.orderTicket.updateMany({
        where: { id: orderId, deliveryStatus: DeliveryStatus.ASSIGNED },
        data: { deliveryStatus: DeliveryStatus.PICKED_UP, pickedUpAt: now },
      });
      if (res.count === 0) throw new BadRequestException('La orden ya fue recogida o no está lista');
      await this.custody.record(
        { type: CustodyEventType.STORE_PICKUP, shipmentId, orderId, actorUserId: userId, method, lat: coords.lat, lng: coords.lng },
        tx,
      );

      const pending = await tx.orderTicket.count({
        where: {
          shipmentId,
          paymentStatus: PaymentStatus.HELD_IN_ESCROW,
          deliveryStatus: { not: DeliveryStatus.PICKED_UP },
        },
      });
      if (pending > 0) return false;

      assertTransition(DeliveryStatus.ASSIGNED, DeliveryStatus.PICKED_UP, 'SYSTEM', shipment.isIntercity);
      const moved = await tx.shipment.updateMany({
        where: { id: shipmentId, status: DeliveryStatus.ASSIGNED },
        data: { status: DeliveryStatus.PICKED_UP, pickedUpAt: now },
      });
      return moved.count > 0;
    });

    await this.notify(order.product.seller.userId, 'Pedido recogido', `El repartidor recogió el pedido ${orderCode(order.id)}.`, `/orders/${order.id}`);
    if (shipmentPicked) await this.runs.onPriorityPickedUp(shipmentId);
    return this.actionResult(shipmentId, shipmentPicked ? 'Todas las órdenes recogidas. Ya puedes salir.' : 'Orden recogida', {
      shipmentPickedUp: shipmentPicked,
    });
  }

  /**
   * Recojo por tienda (BN3 del 30-10): marca juntas todas las órdenes de esa
   * tienda en el envío. Si con eso no queda nada por recoger, el envío pasa a
   * PICKED_UP. Idempotente: si ya estaban recogidas responde el estado actual.
   */
  async pickupSellerOrders(userId: string, shipmentId: string, sellerId?: string, method: HandoffMethod = HandoffMethod.MANUAL) {
    const profile = await this.getActiveProfile(userId);
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: {
        orders: {
          where: { paymentStatus: PaymentStatus.HELD_IN_ESCROW, ...(sellerId ? { product: { sellerId } } : {}) },
          select: { id: true, deliveryStatus: true, pickupStopId: true, product: { select: { sellerId: true, seller: { select: { userId: true } } } } },
        },
      },
    });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    if (shipment.pickupDeliveryId !== profile.id) throw new ForbiddenException('Este envío no está asignado a ti');
    if (shipment.orders.length === 0) throw new BadRequestException(sellerId ? 'Esta tienda no tiene pedidos pagados en el envío' : 'El envío no tiene pedidos pagados');

    const pending = shipment.orders.filter((o) => o.deliveryStatus === DeliveryStatus.ASSIGNED);
    if (pending.length === 0) {
      // Doble toque o reintento: ya estaban recogidas
      return this.actionResult(shipmentId, 'Los pedidos de esta tienda ya estaban recogidos', {
        shipmentPickedUp: shipment.status !== DeliveryStatus.ASSIGNED,
        pickedUpOrderIds: [] as string[],
      });
    }

    // Rutas estándar (recojo por parada): cada paquete pasa por su parada
    if (pending.some((o) => o.pickupStopId)) {
      for (const o of pending) await this.runs.pickupPackage(profile.id, userId, o.id, method);
      return this.actionResult(shipmentId, `${pending.length} pedido(s) recogido(s)`, {
        shipmentPickedUp: false,
        pickedUpOrderIds: pending.map((o) => o.id),
      });
    }

    if (shipment.status !== DeliveryStatus.ASSIGNED) throw new BadRequestException('El envío no está en etapa de recojo');
    const now = new Date();
    const { picked, shipmentPicked } = await this.prisma.$transaction(async (tx) => {
      const picked: string[] = [];
      for (const o of pending) {
        const res = await tx.orderTicket.updateMany({
          where: { id: o.id, deliveryStatus: DeliveryStatus.ASSIGNED, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
          data: { deliveryStatus: DeliveryStatus.PICKED_UP, pickedUpAt: now },
        });
        if (res.count === 0) continue;
        picked.push(o.id);
        await this.custody.record({ type: CustodyEventType.STORE_PICKUP, shipmentId, orderId: o.id, actorUserId: userId, method }, tx);
      }
      const left = await tx.orderTicket.count({
        where: { shipmentId, paymentStatus: PaymentStatus.HELD_IN_ESCROW, deliveryStatus: { not: DeliveryStatus.PICKED_UP } },
      });
      if (left > 0) return { picked, shipmentPicked: false };
      assertTransition(DeliveryStatus.ASSIGNED, DeliveryStatus.PICKED_UP, 'SYSTEM', shipment.isIntercity);
      const moved = await tx.shipment.updateMany({
        where: { id: shipmentId, status: DeliveryStatus.ASSIGNED },
        data: { status: DeliveryStatus.PICKED_UP, pickedUpAt: now },
      });
      return { picked, shipmentPicked: moved.count > 0 };
    });

    const perSeller = new Map<string, number>();
    for (const o of shipment.orders) {
      if (picked.includes(o.id)) perSeller.set(o.product.seller.userId, (perSeller.get(o.product.seller.userId) ?? 0) + 1);
    }
    for (const [sellerUserId, n] of perSeller) {
      await this.notify(sellerUserId, 'Pedido recogido', n === 1 ? 'El repartidor recogió tu pedido.' : `El repartidor recogió ${n} pedidos.`, '/store/orders');
    }
    if (shipmentPicked) await this.runs.onPriorityPickedUp(shipmentId);
    return this.actionResult(
      shipmentId,
      shipmentPicked ? 'Todas las órdenes recogidas. Ya puedes salir.' : `${picked.length} pedido(s) recogido(s). Faltan pedidos de otra tienda.`,
      { shipmentPickedUp: shipmentPicked, pickedUpOrderIds: picked },
    );
  }

  /** Envío local: sale rumbo al comprador. */
  async startTransit(userId: string, shipmentId: string) {
    const { shipment } = await this.loadAsPickup(userId, shipmentId);
    if (shipment.isIntercity) throw new BadRequestException('Un envío interciudad se despacha por transporte');
    await this.move(shipmentId, shipment.status, DeliveryStatus.IN_TRANSIT, 'PICKUP_DELIVERY', shipment.isIntercity);
    await this.notifyBuyer(shipmentId, 'Tu pedido está en camino', 'El repartidor va rumbo a tu dirección.');
    return this.actionResult(shipmentId, 'Envío en camino');
  }

  /** Envío interciudad: el repartidor de origen lo entrega al transporte. */
  async dispatchToCarrier(userId: string, shipmentId: string, dto: DispatchShipmentDto) {
    const { shipment } = await this.loadAsPickup(userId, shipmentId);
    if (!shipment.isIntercity) throw new BadRequestException('Solo los envíos interciudad se despachan por transporte');
    if (shipment.originWarehouseId) throw new BadRequestException('Este envío lo despacha el depósito al transporte');
    await this.move(shipmentId, shipment.status, DeliveryStatus.WITH_CARRIER, 'PICKUP_DELIVERY', true, {
      carrierName: dto.carrierName,
      carrierTrackingCode: dto.carrierTrackingCode ?? null,
      carrierReceiptUrl: dto.carrierReceiptUrl ?? null,
      dispatchedAt: new Date(),
    });
    await this.notifyBuyer(
      shipmentId,
      'Tu pedido viaja a tu ciudad',
      `Despachado con ${dto.carrierName}${dto.carrierTrackingCode ? ` (guía ${dto.carrierTrackingCode})` : ''}.`,
    );
    return this.actionResult(shipmentId, 'Envío despachado al transporte');
  }

  /**
   * Entrega final con el PIN del comprador. Al acertar: envío y órdenes →
   * DELIVERED y cada orden fija confirmationDeadline = ahora + 24 h; el cron
   * releaseEscrowFunds libera el pago al vendedor al vencer ese plazo.
   */
  async deliver(userId: string, shipmentId: string, dto: DeliverShipmentDto) {
    const profile = await this.getActiveProfile(userId);
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    if (shipment.dropoffDeliveryId !== profile.id) throw new ForbiddenException('Este envío no está asignado a ti');
    assertTransition(shipment.status, DeliveryStatus.DELIVERED, 'DROPOFF_DELIVERY', shipment.isIntercity);

    if (!shipment.deliveryCodeEnc) throw new BadRequestException('El envío no tiene PIN de entrega');

    // El intento se consume ANTES de comparar y de forma atómica: varias
    // peticiones en paralelo no pueden saltarse el límite de intentos.
    const attempt = await this.prisma.shipment.updateMany({
      where: { id: shipmentId, codeAttempts: { lt: MAX_DELIVERY_CODE_ATTEMPTS } },
      data: { codeAttempts: { increment: 1 } },
    });
    if (attempt.count === 0) {
      throw new BadRequestException('PIN bloqueado por demasiados intentos. Contacta a soporte.');
    }

    const expected = decrypt(shipment.deliveryCodeEnc);
    const given = (dto.code ?? '').trim();
    const ok = given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));

    if (!ok) {
      const current = await this.prisma.shipment.findUnique({ where: { id: shipmentId }, select: { codeAttempts: true } });
      const left = Math.max(MAX_DELIVERY_CODE_ATTEMPTS - (current?.codeAttempts ?? MAX_DELIVERY_CODE_ATTEMPTS), 0);
      throw new BadRequestException(left > 0 ? `PIN incorrecto. Intentos restantes: ${left}` : 'PIN bloqueado por demasiados intentos. Contacta a soporte.');
    }

    return this.completeDelivery(profile, shipmentId, HandoffMethod.PIN, userId, { proofPhotoUrl: dto.proofPhotoUrl ?? null });
  }

  /**
   * Entrega con el QR del comprador (ya validado por HandoffService: firma,
   * vencimiento y un solo uso). Mismo cierre que con PIN.
   */
  async deliverWithQr(userId: string, shipmentId: string, coords: { lat?: number | null; lng?: number | null } = {}) {
    const profile = await this.getActiveProfile(userId);
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    if (shipment.dropoffDeliveryId !== profile.id) throw new ForbiddenException('Este envío no está asignado a ti');
    assertTransition(shipment.status, DeliveryStatus.DELIVERED, 'DROPOFF_DELIVERY', shipment.isIntercity);
    return this.completeDelivery(profile, shipmentId, HandoffMethod.QR, userId, coords);
  }

  /**
   * Única fuente de verdad de la entrega (PIN o QR): envío y órdenes →
   * DELIVERED y cada orden fija confirmationDeadline = ahora + 24 h; el cron
   * releaseEscrowFunds libera el pago al vendedor al vencer ese plazo.
   */
  private async completeDelivery(
    profile: { id: string },
    shipmentId: string,
    method: HandoffMethod,
    actorUserId: string,
    extra: { proofPhotoUrl?: string | null; lat?: number | null; lng?: number | null } = {},
  ) {
    const now = new Date();
    const deadline = confirmationDeadlineFrom(now);
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.shipment.updateMany({
        where: { id: shipmentId, status: DeliveryStatus.IN_TRANSIT, dropoffDeliveryId: profile.id },
        data: { status: DeliveryStatus.DELIVERED, deliveredAt: now, proofPhotoUrl: extra.proofPhotoUrl ?? null },
      });
      if (res.count === 0) throw new BadRequestException('El estado del envío cambió concurrentemente');
      const held = await tx.orderTicket.findMany({ where: { shipmentId, paymentStatus: PaymentStatus.HELD_IN_ESCROW }, select: { id: true } });
      await tx.orderTicket.updateMany({
        where: { shipmentId, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
        data: { deliveryStatus: DeliveryStatus.DELIVERED, confirmationDeadline: deadline },
      });
      for (const o of held) {
        await this.custody.record({ type: CustodyEventType.DELIVERED, shipmentId, orderId: o.id, actorUserId, method, lat: extra.lat, lng: extra.lng }, tx);
      }
    });

    await this.notifyBuyer(
      shipmentId,
      'Pedido entregado',
      'Tu pedido fue entregado. Tienes 24 horas para reportar cualquier problema.',
    );
    const orders = await this.prisma.orderTicket.findMany({
      where: { shipmentId, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
      select: { id: true, product: { select: { seller: { select: { userId: true } } } } },
    });
    for (const o of orders) {
      await this.notify(o.product.seller.userId, 'Pedido entregado', `El pedido ${orderCode(o.id)} fue entregado. El pago se liberará en 24 horas.`, `/orders/${o.id}`);
    }
    await this.runs.onShipmentDelivered(shipmentId).catch((err) => this.logger.error(`No se pudo cerrar la parada del envío ${shipmentId}`, err as any));
    await emitShipmentUpdated(this.prisma, this.realtime, shipmentId);
    const updated = await this.loadRiderShipment(shipmentId).catch(() => null);
    return { message: 'Entrega confirmada', method, shipment: updated, confirmationDeadline: deadline };
  }

  /**
   * No se pudo entregar: envío → FAILED_DELIVERY, órdenes → DISPUTED y un
   * ticket de soporte por orden. El admin decide reintento, devolución o reembolso.
   */
  async fail(userId: string, shipmentId: string, dto: FailShipmentDto) {
    const profile = await this.getActiveProfile(userId);
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: { buyer: { select: { userId: true } } },
    });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    if (shipment.dropoffDeliveryId !== profile.id) throw new ForbiddenException('Este envío no está asignado a ti');
    assertTransition(shipment.status, DeliveryStatus.FAILED_DELIVERY, 'DROPOFF_DELIVERY', shipment.isIntercity);

    await markShipmentFailed(this.prisma, shipment, dto.reason, userId);
    await this.custody
      .record({ type: CustodyEventType.DELIVERY_FAILED, shipmentId, actorUserId: userId, method: HandoffMethod.MANUAL, note: dto.reason })
      .catch(() => undefined);
    await this.runs.onShipmentFailed(shipmentId, dto.reason).catch((err) => this.logger.error(`No se pudo cerrar la parada del envío ${shipmentId}`, err as any));
    await this.notify(shipment.buyer.userId, 'No pudimos entregar tu pedido', `Motivo: ${dto.reason}. Soporte se comunicará contigo.`, `/orders`);
    return this.actionResult(shipmentId, 'Entrega fallida registrada. Soporte revisará el caso.');
  }

  // ----------------------------------------------------------------- helpers

  private async loadAsPickup(userId: string, shipmentId: string) {
    const profile = await this.getActiveProfile(userId);
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    if (shipment.pickupDeliveryId !== profile.id) throw new ForbiddenException('Este envío no está asignado a ti');
    return { profile, shipment };
  }

  private async move(
    shipmentId: string,
    from: DeliveryStatus,
    to: DeliveryStatus,
    actor: 'PICKUP_DELIVERY' | 'DROPOFF_DELIVERY',
    isIntercity: boolean,
    extra: Prisma.ShipmentUpdateManyMutationInput = {},
  ) {
    assertTransition(from, to, actor, isIntercity);
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.shipment.updateMany({ where: { id: shipmentId, status: from }, data: { status: to, ...extra } });
      if (res.count === 0) throw new BadRequestException('El estado del envío cambió concurrentemente');
      await tx.orderTicket.updateMany({
        where: { shipmentId, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
        data: { deliveryStatus: to },
      });
    });
  }

  private async notifyBuyer(shipmentId: string, title: string, message: string) {
    const s = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: { buyer: { select: { userId: true } } },
    });
    if (s?.buyer?.userId) await this.notify(s.buyer.userId, title, message, `/orders`);
  }
}

/**
 * Marca un envío como fallido (lo usan el repartidor y el admin): órdenes
 * HELD_IN_ESCROW → DISPUTED y un ticket de soporte por orden, todo atómico.
 */
export async function markShipmentFailed(
  prisma: PrismaService,
  shipment: { id: string; status: DeliveryStatus; buyer: { userId: string } },
  reason: string,
  _actorUserId: string,
  reportedBy: 'RIDER' | 'SUPPORT' = 'RIDER',
) {
  await prisma.$transaction(async (tx) => {
    const res = await tx.shipment.updateMany({
      where: { id: shipment.id, status: shipment.status },
      data: { status: DeliveryStatus.FAILED_DELIVERY, failedReason: reason },
    });
    if (res.count === 0) throw new BadRequestException('El estado del envío cambió concurrentemente');

    const orders = await tx.orderTicket.findMany({
      where: { shipmentId: shipment.id, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
      select: { id: true },
    });
    await tx.orderTicket.updateMany({
      where: { shipmentId: shipment.id, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
      data: { deliveryStatus: DeliveryStatus.FAILED_DELIVERY, paymentStatus: PaymentStatus.DISPUTED },
    });
    for (const o of orders) {
      await tx.supportTicket.create({
        data: {
          creatorId: shipment.buyer.userId,
          entityType: 'ORDER',
          relatedEntityId: o.id,
          reason: `${reportedBy === 'SUPPORT' ? TICKET_REASON_PREFIX.SUPPORT_FAILED : TICKET_REASON_PREFIX.RIDER_FAILED}${reason}`,
          status: 'OPEN',
        },
      });
    }
  });
}
