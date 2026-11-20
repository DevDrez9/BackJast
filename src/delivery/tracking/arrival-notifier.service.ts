import { Injectable, Logger, Optional } from '@nestjs/common';
import { RunStatus, StopStatus, StopType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { RealtimeHub } from '../../common/realtime/realtime-hub.service';

const ACTIVE_STOP: StopStatus[] = [StopStatus.PENDING, StopStatus.ARRIVED];

type StopRef = {
  id: string;
  runId: string;
  type: StopType;
  sellerId: string | null;
  shipmentId: string | null;
};

/**
 * Avisos de llegada (tienda y comprador). Cada aviso tiene su marca
 * (nearNotifiedAt / arrivedNotifiedAt) que se toma con un updateMany
 * condicionado: aunque varias instancias procesen la misma posición, el aviso
 * sale una sola vez. Llega por socket, notificación in-app y push.
 */
@Injectable()
export class ArrivalNotifier {
  private readonly logger = new Logger(ArrivalNotifier.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  private async notify(userId: string, title: string, message: string, link: string) {
    try {
      await this.notifications.createNotification(userId, title, message, 'DELIVERY', link);
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}: ${title}`, err as any);
    }
  }

  /** Dueño + encargados activos de una tienda. */
  async storeUserIds(sellerId: string): Promise<string[]> {
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { id: sellerId },
      select: { userId: true, staff: { where: { isActive: true }, select: { userId: true } } },
    });
    if (!seller) return [];
    return [seller.userId, ...seller.staff.map((s) => s.userId)];
  }

  private async buyerUserId(shipmentId: string): Promise<string | null> {
    const s = await this.prisma.shipment.findUnique({ where: { id: shipmentId }, select: { buyer: { select: { userId: true } } } });
    return s?.buyer?.userId ?? null;
  }

  /** "El repartidor está cerca" (ETA ≤ 5 min o ≤ 500 m). */
  async near(stop: StopRef, etaSeconds: number | null) {
    const claimed = await this.prisma.runStop.updateMany({
      where: { id: stop.id, nearNotifiedAt: null, status: { in: ACTIVE_STOP } },
      data: { nearNotifiedAt: new Date() },
    });
    if (!claimed.count) return false;
    const minutes = etaSeconds != null ? Math.max(1, Math.round(etaSeconds / 60)) : null;
    if (stop.type === StopType.BUYER_DROPOFF && stop.shipmentId) {
      const buyer = await this.buyerUserId(stop.shipmentId);
      if (buyer) {
        await this.notify(buyer, 'El repartidor está cerca', minutes ? `Llega en unos ${minutes} min.` : 'Llega en unos minutos.', '/orders');
        this.realtime?.emitToUser(buyer, 'riderNear', { shipmentId: stop.shipmentId, runId: stop.runId, etaSeconds });
      }
    } else if (stop.type === StopType.STORE_PICKUP && stop.sellerId) {
      for (const userId of await this.storeUserIds(stop.sellerId)) {
        await this.notify(userId, 'El repartidor está por llegar', minutes ? `Llega en unos ${minutes} min. Ten los pedidos listos.` : 'Ten los pedidos listos.', '/orders');
      }
      this.realtime?.emitToStore(stop.sellerId, 'riderNear', { runId: stop.runId, stopId: stop.id, etaSeconds });
    }
    return true;
  }

  /**
   * "El repartidor llegó" (≤ 100 m o botón "Llegué"). Marca la parada ARRIVED
   * si seguía PENDING.
   */
  async arrived(stop: StopRef) {
    const now = new Date();
    await this.prisma.runStop.updateMany({ where: { id: stop.id, status: StopStatus.PENDING }, data: { status: StopStatus.ARRIVED, arrivedAt: now } });
    const claimed = await this.prisma.runStop.updateMany({
      where: { id: stop.id, arrivedNotifiedAt: null },
      data: { arrivedNotifiedAt: now, nearNotifiedAt: now },
    });
    if (!claimed.count) return false;
    if (stop.type === StopType.BUYER_DROPOFF && stop.shipmentId) {
      const buyer = await this.buyerUserId(stop.shipmentId);
      if (buyer) {
        await this.notify(buyer, 'El repartidor llegó', 'Ten a mano tu QR de entrega (o el PIN) para recibir tu pedido.', '/orders');
        this.realtime?.emitToUser(buyer, 'riderArrived', { shipmentId: stop.shipmentId, runId: stop.runId });
      }
    } else if (stop.type === StopType.STORE_PICKUP && stop.sellerId) {
      for (const userId of await this.storeUserIds(stop.sellerId)) {
        await this.notify(userId, 'El repartidor llegó a tu tienda', 'Entrégale los pedidos: escaneará la etiqueta QR de cada uno.', '/orders');
      }
      this.realtime?.emitToStore(stop.sellerId, 'riderArrived', { runId: stop.runId, stopId: stop.id });
    }
    return true;
  }

  /**
   * Progreso de una ruta de entrega: a cada comprador pendiente se le avisa
   * cuántas paradas faltan antes de la suya (evento `deliveryProgress`).
   */
  async progress(runId: string) {
    if (!this.realtime) return;
    const run = await this.prisma.deliveryRun.findUnique({
      where: { id: runId },
      select: {
        status: true,
        stops: {
          where: { type: StopType.BUYER_DROPOFF, status: { in: ACTIVE_STOP } },
          orderBy: { sequence: 'asc' },
          select: { shipmentId: true, etaAt: true, shipment: { select: { buyer: { select: { userId: true } } } } },
        },
      },
    });
    if (!run || run.status !== RunStatus.IN_PROGRESS) return;
    run.stops.forEach((s, idx) => {
      this.realtime!.emitToUser(s.shipment?.buyer?.userId, 'deliveryProgress', { shipmentId: s.shipmentId, runId, stopsAway: idx, etaAt: s.etaAt });
    });
  }
}
