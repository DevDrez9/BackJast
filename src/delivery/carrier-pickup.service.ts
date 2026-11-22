import { DeliveryCron } from '../config/delivery-cron';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { CustodyEventType, DeliveryStatus, HandoffMethod, PaymentStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeHub } from '../common/realtime/realtime-hub.service';
import { emitShipmentUpdated } from '../common/realtime/realtime-events';
import { orderCode, ticketCode } from '../common/utils/display-code.util';
import { CustodyService } from './custody/custody.service';
import { ShipmentActor, assertTransition, confirmationDeadlineFrom } from './shipment-state';

/** Días en la oficina de la transportadora tras los que el envío se da por recogido (si el comprador no lo confirmó ni reclamó). */
export const CARRIER_PICKUP_AUTO_CONFIRM_DAYS = Number(process.env.CARRIER_PICKUP_AUTO_CONFIRM_DAYS) || 5;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Envío a una ciudad sin delivery (19-11-2026). El paquete sale del depósito
 * de origen a la transportadora asociada (WITH_CARRIER), llega a su oficina en
 * la ciudad del comprador (AT_DEST_CITY, la marca el admin con la dirección de
 * la oficina) y el comprador lo recoge:
 * - el comprador toca «Ya lo recogí» → DELIVERED (y corren las 24 h para reclamar), o
 * - el admin lo marca recogido (con el comprobante de la transportadora), o
 * - pasados CARRIER_PICKUP_AUTO_CONFIRM_DAYS días en la oficina sin reclamo, se da por recogido.
 */
@Injectable()
export class CarrierPickupService {
  private readonly logger = new Logger(CarrierPickupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly custody: CustodyService,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  /** El comprador confirma que lo recogió en la oficina. */
  async buyerCollected(userId: string, shipmentId: string) {
    const shipment = await this.load(shipmentId);
    if (shipment.buyer.userId !== userId) throw new ForbiddenException('Este envío no es tuyo');
    return this.complete(shipment, 'BUYER', userId, 'El comprador confirmó que lo recogió en la transportadora');
  }

  /** El admin lo marca recogido (p. ej. con el comprobante de la transportadora). */
  async adminCollected(adminId: string, shipmentId: string, note?: string) {
    const shipment = await this.load(shipmentId);
    return this.complete(shipment, 'ADMIN', adminId, note?.trim() || 'Marcado como recogido por el admin');
  }

  /** Cada hora: avisa a los 3 días y da por recogidos los que superaron el plazo. */
  @DeliveryCron(CronExpression.EVERY_HOUR)
  async autoConfirm(now = new Date()) {
    const due = await this.prisma.shipment.findMany({
      where: {
        carrierPickup: true,
        status: DeliveryStatus.AT_DEST_CITY,
        arrivedAt: { lte: new Date(now.getTime() - CARRIER_PICKUP_AUTO_CONFIRM_DAYS * DAY_MS) },
        // Con un reclamo abierto (orden en disputa) no se confirma solo
        orders: { none: { paymentStatus: PaymentStatus.DISPUTED } },
      },
      include: { buyer: { select: { userId: true } } },
      take: 100,
    });
    let done = 0;
    for (const s of due) {
      try {
        await this.complete(s, 'SYSTEM', null, `Se dio por recogido: ${CARRIER_PICKUP_AUTO_CONFIRM_DAYS} días en la oficina de la transportadora sin reclamo`);
        done++;
      } catch (err) {
        this.logger.error(`No se pudo dar por recogido el envío ${s.id}: ${(err as Error)?.message ?? err}`);
      }
    }
    if (done) this.logger.log(`${done} envío(s) en transportadora dados por recogidos`);
    return done;
  }

  // ---------------------------------------------------------------- internos

  private async load(shipmentId: string) {
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId }, include: { buyer: { select: { userId: true } } } });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    return shipment;
  }

  private async complete(
    shipment: { id: string; status: DeliveryStatus; isIntercity: boolean; carrierPickup: boolean; buyer: { userId: string } },
    actor: ShipmentActor,
    actorUserId: string | null,
    note: string,
  ) {
    if (!shipment.carrierPickup) throw new BadRequestException('Este envío se entrega a domicilio con PIN o QR');
    if (shipment.status !== DeliveryStatus.AT_DEST_CITY) {
      throw new BadRequestException('El envío todavía no llegó a la oficina de la transportadora');
    }
    assertTransition(shipment.status, DeliveryStatus.DELIVERED, actor, shipment.isIntercity);
    const now = new Date();
    const deadline = confirmationDeadlineFrom(now);
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.shipment.updateMany({
        where: { id: shipment.id, status: DeliveryStatus.AT_DEST_CITY, carrierPickup: true },
        data: { status: DeliveryStatus.DELIVERED, deliveredAt: now },
      });
      if (res.count === 0) throw new BadRequestException('El estado del envío cambió concurrentemente');
      const held = await tx.orderTicket.findMany({ where: { shipmentId: shipment.id, paymentStatus: PaymentStatus.HELD_IN_ESCROW }, select: { id: true } });
      await tx.orderTicket.updateMany({
        where: { shipmentId: shipment.id, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
        data: { deliveryStatus: DeliveryStatus.DELIVERED, confirmationDeadline: deadline },
      });
      for (const o of held) {
        await this.custody.record({ type: CustodyEventType.DELIVERED, shipmentId: shipment.id, orderId: o.id, actorUserId, method: HandoffMethod.MANUAL, note }, tx);
      }
    });

    await this.notify(
      shipment.buyer.userId,
      'Pedido recogido',
      `Tu pedido ${ticketCode(shipment.id)} figura como recogido en la transportadora. Tienes 24 horas para reportar cualquier problema.`,
      '/orders',
    );
    const orders = await this.prisma.orderTicket.findMany({
      where: { shipmentId: shipment.id, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
      select: { id: true, product: { select: { seller: { select: { userId: true } } } } },
    });
    for (const o of orders) {
      await this.notify(o.product.seller.userId, 'Pedido entregado', `El pedido ${orderCode(o.id)} se recogió en la transportadora. El pago se liberará en 24 horas.`, `/orders/${o.id}`);
    }
    await emitShipmentUpdated(this.prisma, this.realtime, shipment.id).catch(() => undefined);
    return { message: 'Envío recogido', shipmentId: shipment.id, status: DeliveryStatus.DELIVERED, confirmationDeadline: deadline };
  }

  private async notify(userId: string, title: string, message: string, link: string) {
    try {
      await this.notifications.createNotification(userId, title, message, 'DELIVERY', link);
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}: ${title}`, err as any);
    }
  }
}

