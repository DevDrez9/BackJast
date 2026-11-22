import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import {
  CustodyEventType,
  DeliveryStatus,
  DeliveryType,
  HandoffMethod,
  PaymentStatus,
  Prisma,
  RiderType,
  RunStatus,
  RunType,
  StopStatus,
  StopType,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { RealtimeHub } from '../../common/realtime/realtime-hub.service';
import { emitShipmentUpdated } from '../../common/realtime/realtime-events';
import { CustodyService } from '../custody/custody.service';
import { RoutingService } from '../routing/routing.service';
import { toLatLng } from '../routing/geo.util';
import { ArrivalNotifier } from '../tracking/arrival-notifier.service';
import { assertTransition } from '../shipment-state';
import { boliviaClock } from '../warehouses/route-window.util';
import { zoneKey } from '../zones';
import { resolveDisplayName } from '../../users/display-name.util';
import { ZONE_VIEW_SELECT, contrastText } from '../delivery-zones/zone.util';

export const ACTIVE_RUN_STATUSES: RunStatus[] = [RunStatus.ASSIGNED, RunStatus.IN_PROGRESS];
export const OPEN_RUN_STATUSES: RunStatus[] = [RunStatus.PLANNED, RunStatus.ASSIGNED, RunStatus.IN_PROGRESS];
const OPEN_STOP: StopStatus[] = [StopStatus.PENDING, StopStatus.ARRIVED];
/** Minutos que se calculan por parada (entregar / recoger). */
export const STOP_SERVICE_SECONDS = Number(process.env.RUN_STOP_SERVICE_SECONDS) || 300;

export interface Coords {
  lat?: number | null;
  lng?: number | null;
}

/** Lo que ve el repartidor de una ruta: paradas en orden, con tiendas, pedidos y comprador. */
export const RUN_INCLUDE = {
  warehouse: { select: { id: true, code: true, name: true, address: true, lat: true, lng: true, phone: true } },
  rider: { select: { id: true, riderType: true, vehicleType: true, licensePlate: true, user: { select: { displayName: true, email: true, phone: true } } } },
  zone: { select: ZONE_VIEW_SELECT },
  stops: {
    orderBy: { sequence: 'asc' },
    include: {
      zone: { select: ZONE_VIEW_SELECT },
      seller: { select: { id: true, storeName: true, pickupReference: true, pickupPhone: true, pickupHours: true } },
      orders: {
        select: { id: true, quantity: true, size: true, deliveryStatus: true, paymentStatus: true, product: { select: { id: true, title: true, imageUrls: true } } },
      },
      shipment: {
        select: {
          id: true,
          status: true,
          deliveryType: true,
          dropoffReference: true,
          dropoffPhone: true,
          receptionFrom: true,
          receptionTo: true,
          buyer: { select: { user: { select: { displayName: true, email: true } } } },
          orders: {
            where: { paymentStatus: { not: PaymentStatus.AWAITING_QR } },
            select: { id: true, quantity: true, size: true, deliveryStatus: true, shelfCode: true, product: { select: { id: true, title: true } } },
          },
        },
      },
    },
  },
} satisfies Prisma.DeliveryRunInclude;

type RunRow = Prisma.DeliveryRunGetPayload<{ include: typeof RUN_INCLUDE }>;

function withTextColor<T extends { color: string } | null>(zone: T) {
  return zone ? { ...zone, textColor: contrastText(zone.color) } : null;
}

/** Minutos de la salida planificada (o real) al fin estimado; si no hay, manejo + paradas. */
export function estimatedMinutes(run: { plannedStartAt?: Date | null; startedAt?: Date | null; estimatedEndAt?: Date | null; durationS?: number | null; stops?: unknown[] }): number | null {
  const start = run.startedAt ?? run.plannedStartAt;
  if (start && run.estimatedEndAt) return Math.max(1, Math.round((run.estimatedEndAt.getTime() - start.getTime()) / 60000));
  if (run.durationS == null) return null;
  return Math.max(1, Math.round((run.durationS + (run.stops?.length ?? 0) * STOP_SERVICE_SECONDS) / 60));
}

const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  PLANNED: 'Sin repartidor',
  ASSIGNED: 'Asignada',
  IN_PROGRESS: 'En curso',
  COMPLETED: 'Terminada',
  CANCELLED: 'Cancelada',
};

/**
 * Etapa de una ruta PRIORITY en curso. La ruta prioritaria nace IN_PROGRESS al
 * asignarse (la moto sale directo a la tienda, sin botón «Iniciar»: así el
 * rastreo y el aviso «El repartidor está por llegar» a la tienda funcionan
 * antes del recojo). BT8 del 05-11: el panel mostraba «En curso» antes del
 * recojo; `phase` / `statusLabel` dicen en qué tramo va.
 */
export function runPhase(run: { type: RunType; status: RunStatus; stops: { type: StopType; status: StopStatus }[] }): 'TO_STORE' | 'TO_BUYER' | null {
  if (run.type !== RunType.PRIORITY || run.status !== RunStatus.IN_PROGRESS) return null;
  const store = run.stops.find((s) => s.type === StopType.STORE_PICKUP);
  return store && OPEN_STOP.includes(store.status) ? 'TO_STORE' : 'TO_BUYER';
}

export function runStatusLabel(run: { type: RunType; status: RunStatus; stops: { type: StopType; status: StopStatus }[] }): string {
  const phase = runPhase(run);
  if (phase === 'TO_STORE') return 'Yendo a la tienda';
  if (phase === 'TO_BUYER') return 'En camino al comprador';
  return RUN_STATUS_LABEL[run.status] ?? run.status;
}

/**
 * Forma pública de una ruta (nombre del comprador resuelto, contadores).
 * `list`: en los listados no va la `geometry` (el recorrido para el mapa, lo
 * más pesado con Mapbox); viene en el detalle (`GET …/runs/:id`). BT4 del 05-11.
 */
export function shapeRun(run: RunRow, opts: { hideBuyer?: boolean; list?: boolean } = {}) {
  const { rider, stops, zone, ...rest } = run;
  const packages = stops.reduce((acc, s) => acc + (s.type === StopType.STORE_PICKUP ? s.orders.length : s.shipment?.orders.length ?? 0), 0);
  return {
    ...rest,
    ...(opts.list ? { geometry: null, hasGeometry: run.geometry != null } : { hasGeometry: run.geometry != null }),
    statusLabel: runStatusLabel(run),
    phase: runPhase(run),
    zone: withTextColor(zone),
    // Tiempo estimado de recorrido completo (manejo + paradas + esperas por horario), en minutos
    estimatedMinutes: estimatedMinutes(run),
    rider: rider ? { id: rider.id, riderType: rider.riderType, vehicleType: rider.vehicleType, licensePlate: rider.licensePlate, displayName: resolveDisplayName(rider.user), phone: rider.user.phone } : null,
    packages,
    stopsCount: stops.length,
    stops: stops.map((s) => {
      const { shipment, zone: stopZone, ...stop } = s;
      return {
        ...stop,
        zone: withTextColor(stopZone),
        shipment: shipment
          ? {
              ...(({ buyer, ...sh }) => sh)(shipment),
              buyerName: resolveDisplayName(shipment.buyer?.user),
              ...(opts.hideBuyer ? { dropoffReference: null, dropoffPhone: null, buyerName: null } : {}),
            }
          : null,
      };
    }),
  };
}

/**
 * Rutas de reparto (las asigna el turno, ShiftsService): iniciar, recoger en tiendas, cargar en el
 * depósito, paradas (llegué / falla) y cierre. La generación está en
 * RoutePlannerService. Las entregas al comprador las cierra DeliveryService
 * (PIN o QR) y avisa aquí con onShipmentDelivered / onShipmentFailed.
 */
@Injectable()
export class RunsService {
  private readonly logger = new Logger(RunsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly custody: CustodyService,
    private readonly routing: RoutingService,
    private readonly arrivals: ArrivalNotifier,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  private async notify(userId: string | null | undefined, title: string, message: string, link = '/orders') {
    if (!userId) return;
    try {
      await this.notifications.createNotification(userId, title, message, 'DELIVERY', link);
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}: ${title}`, err as any);
    }
  }

  async riderProfile(userId: string) {
    const profile = await this.prisma.deliveryProfile.findUnique({ where: { userId } });
    if (!profile || profile.deletedAt) throw new ForbiddenException('No eres repartidor');
    if (!profile.isVerified) throw new ForbiddenException('Tu cuenta de repartidor aún no está verificada');
    if (!profile.isActive) throw new ForbiddenException('Tu cuenta de repartidor está inactiva');
    return profile;
  }

  async loadRun(runId: string) {
    const run = await this.prisma.deliveryRun.findUnique({ where: { id: runId }, include: RUN_INCLUDE });
    if (!run) throw new NotFoundException('Ruta no encontrada');
    return run;
  }

  private async ownRun(userId: string, runId: string) {
    const profile = await this.riderProfile(userId);
    const run = await this.loadRun(runId);
    if (run.riderId !== profile.id) throw new ForbiddenException('Esta ruta no es tuya');
    return { profile, run };
  }

  // ---------------------------------------------------------- repartidor

  /**
   * Mis rutas activas (ASSIGNED / IN_PROGRESS), TODAS y en el orden en que se
   * hacen: la que está en curso primero y después las asignadas por hora de
   * salida (el front pone «Iniciar» en la primera). Antes: las 10 más nuevas
   * primero, y con 11 rutas abiertas (BT4/BT6 del 05-11) la más vieja quedaba
   * fuera. Con `all`: también las terminadas (las 50 más nuevas).
   */
  async listMine(userId: string, includeFinished = false) {
    const profile = await this.riderProfile(userId);
    const active = await this.prisma.deliveryRun.findMany({
      where: { riderId: profile.id, status: { in: ACTIVE_RUN_STATUSES } },
      orderBy: [{ plannedStartAt: 'asc' }, { createdAt: 'asc' }],
      take: 100,
      include: RUN_INCLUDE,
    });
    active.sort((a, b) => Number(b.status === RunStatus.IN_PROGRESS) - Number(a.status === RunStatus.IN_PROGRESS));
    // B2 del 19-11: las rutas asignadas sin paradas abiertas (o de días anteriores)
    // no se muestran ni cuentan en la cola; RunCleanupService las cierra.
    const today = boliviaClock().date.getTime();
    const doable = active.filter((r) => {
      if (r.status === RunStatus.IN_PROGRESS || r.type === RunType.PRIORITY) return true;
      const open = r.stops.some((st) => st.type !== StopType.WAREHOUSE && OPEN_STOP.includes(st.status));
      return open && r.serviceDate.getTime() >= today;
    });
    const busy = doable.some((r) => r.status === RunStatus.IN_PROGRESS);
    let position = 0;
    const shaped = doable.map((r) => {
      const queued = r.status === RunStatus.ASSIGNED ? ++position : null;
      // `canStart`: el back permite iniciar una ruta asignada si no hay otra en curso.
      // `queuePosition`: orden sugerido (1 = la siguiente). El front no tiene que deducir la cola.
      return { ...shapeRun(r, { list: true }), queuePosition: queued, canStart: r.status === RunStatus.ASSIGNED && !busy };
    });
    if (!includeFinished) return shaped;
    const done = await this.prisma.deliveryRun.findMany({
      where: { riderId: profile.id, status: { notIn: ACTIVE_RUN_STATUSES } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: RUN_INCLUDE,
    });
    return [...shaped, ...done.map((r) => ({ ...shapeRun(r, { list: true }), queuePosition: null, canStart: false }))];
  }

  async getMine(userId: string, runId: string) {
    const { run } = await this.ownRun(userId, runId);
    return shapeRun(run);
  }

  /**
   * Iniciar la ruta. Entrega: los envíos que no se cargaron salen de la ruta
   * (vuelven al depósito para la próxima generación). Recojo: avisa a las tiendas.
   */
  async start(userId: string, runId: string) {
    const { profile, run } = await this.ownRun(userId, runId);
    if (run.status !== RunStatus.ASSIGNED) throw new BadRequestException('La ruta ya fue iniciada o terminó');
    // Con turnos un repartidor puede tener varias rutas asignadas: se hacen de a una
    const inProgress = await this.prisma.deliveryRun.count({ where: { riderId: profile.id, status: RunStatus.IN_PROGRESS, id: { not: runId } } });
    if (inProgress) throw new BadRequestException('Termina tu ruta en curso antes de iniciar la siguiente');
    let skipped = 0;
    if (run.type === RunType.DELIVERY) {
      const loaded = run.stops.filter((s) => s.type === StopType.BUYER_DROPOFF && s.shipment?.status === DeliveryStatus.IN_TRANSIT);
      if (!loaded.length) throw new BadRequestException('Carga al menos un paquete antes de salir (escanea su etiqueta en el depósito)');
      const notLoaded = run.stops.filter((s) => s.type === StopType.BUYER_DROPOFF && s.shipment?.status !== DeliveryStatus.IN_TRANSIT);
      if (notLoaded.length) {
        await this.prisma.runStop.updateMany({ where: { id: { in: notLoaded.map((s) => s.id) } }, data: { status: StopStatus.SKIPPED, failReason: 'No se cargó en el depósito' } });
        skipped = notLoaded.length;
      }
    }
    const res = await this.prisma.deliveryRun.updateMany({ where: { id: runId, status: RunStatus.ASSIGNED }, data: { status: RunStatus.IN_PROGRESS, startedAt: new Date() } });
    if (!res.count) throw new BadRequestException('La ruta ya fue iniciada o terminó');
    await this.refreshEtas(runId);
    if (run.type === RunType.PICKUP) {
      for (const s of run.stops) {
        if (s.type === StopType.STORE_PICKUP && s.sellerId) {
          for (const uid of await this.arrivals.storeUserIds(s.sellerId)) {
            await this.notify(uid, 'Repartidor en camino', 'Un repartidor salió a recoger tus pedidos. Tenlos listos con su etiqueta QR.');
          }
        }
      }
    } else {
      await this.arrivals.progress(runId);
    }
    return { ...shapeRun(await this.loadRun(runId)), skipped, message: skipped ? `Ruta iniciada. ${skipped} parada(s) sin cargar salieron de la ruta.` : 'Ruta iniciada' };
  }

  /** Botón "Llegué" (por si el GPS falla). */
  async stopArrived(userId: string, runId: string, stopId: string) {
    const { run } = await this.ownRun(userId, runId);
    if (run.status !== RunStatus.IN_PROGRESS) throw new BadRequestException('La ruta no está en curso');
    const stop = run.stops.find((s) => s.id === stopId);
    if (!stop) throw new NotFoundException('Parada no encontrada');
    if (!OPEN_STOP.includes(stop.status)) throw new BadRequestException('La parada ya se cerró');
    await this.arrivals.arrived(stop);
    return { ...shapeRun(await this.loadRun(runId)), message: 'Llegada registrada' };
  }

  /**
   * Recojo fallido en una tienda (cerrada, pedido no listo): los pedidos que no
   * se levantaron vuelven al pool de la próxima generación de rutas.
   */
  async failPickupStop(userId: string, runId: string, stopId: string, reason: string) {
    const { run } = await this.ownRun(userId, runId);
    const stop = run.stops.find((s) => s.id === stopId);
    if (!stop) throw new NotFoundException('Parada no encontrada');
    if (stop.type !== StopType.STORE_PICKUP) throw new BadRequestException('Esta parada es una entrega: márcala como entrega fallida desde el envío');
    if (!OPEN_STOP.includes(stop.status)) throw new BadRequestException('La parada ya se cerró');
    await this.prisma.$transaction(async (tx) => {
      await tx.runStop.update({ where: { id: stopId }, data: { status: StopStatus.FAILED, failReason: reason, completedAt: new Date() } });
      await tx.orderTicket.updateMany({ where: { pickupStopId: stopId, deliveryStatus: DeliveryStatus.READY_FOR_PICKUP }, data: { pickupStopId: null } });
    });
    if (stop.sellerId) {
      for (const uid of await this.arrivals.storeUserIds(stop.sellerId)) {
        await this.notify(uid, 'No se pudo recoger tu pedido', `Motivo: ${reason}. Se incluirá en la próxima ruta de recojo.`);
      }
    }
    await this.maybeComplete(runId);
    return { ...shapeRun(await this.loadRun(runId)), message: 'Parada marcada como fallida' };
  }

  // ------------------------------------------------- escaneos (HandoffService)

  /** Recojo estándar en la tienda: la etiqueta del paquete se escanea en la parada de la ruta. */
  async pickupPackage(profileId: string, actorUserId: string, orderId: string, method: HandoffMethod, coords: Coords = {}) {
    const order = await this.prisma.orderTicket.findUnique({
      where: { id: orderId },
      include: { pickupStop: { include: { run: true } }, shipment: true, product: { select: { title: true, sellerId: true } } },
    });
    if (!order) throw new NotFoundException('Orden no encontrada');
    if (!order.shipmentId || !order.shipment) throw new BadRequestException('La orden no tiene envío por la app');
    const { shipmentId } = order;
    const stop = order.pickupStop;
    if (!stop || stop.run.riderId !== profileId) throw new ForbiddenException('Este paquete no está en tu ruta de recojo');
    if (stop.run.status === RunStatus.ASSIGNED) {
      await this.prisma.deliveryRun.updateMany({ where: { id: stop.runId, status: RunStatus.ASSIGNED }, data: { status: RunStatus.IN_PROGRESS, startedAt: new Date() } });
    } else if (stop.run.status !== RunStatus.IN_PROGRESS) {
      throw new BadRequestException('La ruta no está en curso');
    }
    if (order.paymentStatus !== PaymentStatus.HELD_IN_ESCROW) throw new BadRequestException('La orden no está pagada o está en disputa');

    const now = new Date();
    const stopDone = await this.prisma.$transaction(async (tx) => {
      const res = await tx.orderTicket.updateMany({
        where: { id: orderId, deliveryStatus: DeliveryStatus.READY_FOR_PICKUP, pickupStopId: stop.id },
        data: { deliveryStatus: DeliveryStatus.PICKED_UP, pickedUpAt: now },
      });
      if (!res.count) throw new BadRequestException('La orden ya fue recogida o no está lista');
      await this.custody.record(
        { type: CustodyEventType.STORE_PICKUP, shipmentId, orderId, actorUserId, runId: stop.runId, method, lat: coords.lat, lng: coords.lng },
        tx,
      );
      await tx.runStop.updateMany({ where: { id: stop.id, status: StopStatus.PENDING }, data: { status: StopStatus.ARRIVED, arrivedAt: now } });
      const pending = await tx.orderTicket.count({
        where: { pickupStopId: stop.id, deliveryStatus: DeliveryStatus.READY_FOR_PICKUP, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
      });
      if (pending > 0) return false;
      await tx.runStop.update({ where: { id: stop.id }, data: { status: StopStatus.DONE, completedAt: now } });
      return true;
    });

    if (order.product.sellerId) {
      for (const uid of await this.arrivals.storeUserIds(order.product.sellerId)) {
        await this.notify(uid, 'Pedido recogido', `El repartidor recogió "${order.product.title}". Va al depósito.`, `/orders/${orderId}`);
      }
    }
    await emitShipmentUpdated(this.prisma, this.realtime, shipmentId);
    if (stopDone) await this.refreshEtas(stop.runId);
    return { runId: stop.runId, stopId: stop.id, stopDone, message: stopDone ? 'Todos los pedidos de esta tienda recogidos' : 'Pedido recogido' };
  }

  /**
   * Carga en el depósito (ruta de entrega): el repartidor escanea cada paquete
   * del envío. Con todos cargados el envío pasa a IN_TRANSIT a su nombre.
   */
  async loadPackage(profileId: string, actorUserId: string, orderId: string, method: HandoffMethod, coords: Coords = {}) {
    const order = await this.prisma.orderTicket.findUnique({ where: { id: orderId }, include: { shipment: true } });
    if (!order) throw new NotFoundException('Orden no encontrada');
    if (!order.shipmentId || !order.shipment) throw new BadRequestException('La orden no tiene envío por la app');
    const { shipmentId, shipment } = order;
    const stop = await this.prisma.runStop.findFirst({
      where: {
        shipmentId,
        type: StopType.BUYER_DROPOFF,
        status: { in: OPEN_STOP },
        run: { riderId: profileId, type: RunType.DELIVERY, status: { in: ACTIVE_RUN_STATUSES } },
      },
      include: { run: true },
    });
    if (!stop) throw new ForbiddenException('Este paquete no está en tu ruta de entrega');
    const fromStatus = shipment.isIntercity ? DeliveryStatus.AT_DEST_CITY : DeliveryStatus.AT_WAREHOUSE;
    if (shipment.status !== fromStatus) throw new BadRequestException('El envío no está listo en el depósito');
    if (order.paymentStatus !== PaymentStatus.HELD_IN_ESCROW) throw new BadRequestException('La orden no está pagada o está en disputa');
    assertTransition(fromStatus, DeliveryStatus.IN_TRANSIT, 'RUN_RIDER', shipment.isIntercity);

    const now = new Date();
    const shipmentLoaded = await this.prisma.$transaction(async (tx) => {
      const res = await tx.orderTicket.updateMany({
        where: { id: orderId, deliveryStatus: fromStatus, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
        data: { deliveryStatus: DeliveryStatus.IN_TRANSIT },
      });
      if (!res.count) throw new BadRequestException('Este paquete ya fue cargado');
      await this.custody.record(
        { type: CustodyEventType.LOADED_FOR_DELIVERY, shipmentId: shipment.id, orderId, actorUserId, warehouseId: order.warehouseId, runId: stop.runId, method, lat: coords.lat, lng: coords.lng },
        tx,
      );
      const pending = await tx.orderTicket.count({
        where: { shipmentId: shipment.id, paymentStatus: PaymentStatus.HELD_IN_ESCROW, deliveryStatus: { not: DeliveryStatus.IN_TRANSIT } },
      });
      if (pending > 0) return false;
      const moved = await tx.shipment.updateMany({
        where: { id: shipment.id, status: fromStatus },
        data: { status: DeliveryStatus.IN_TRANSIT, dropoffDeliveryId: profileId, dispatchedAt: now, codeAttempts: 0 },
      });
      return moved.count > 0;
    });

    if (shipmentLoaded) {
      const buyer = await this.prisma.buyerProfile.findUnique({ where: { id: shipment.buyerId }, select: { userId: true } });
      await this.notify(buyer?.userId, 'Tu pedido salió a reparto', 'Te avisaremos cuando el repartidor esté cerca.');
      await emitShipmentUpdated(this.prisma, this.realtime, shipment.id);
    }
    return { runId: stop.runId, stopId: stop.id, shipmentLoaded, message: shipmentLoaded ? 'Envío cargado completo' : 'Paquete cargado (faltan otros del mismo envío)' };
  }

  // -------------------------------------------- avisos desde DeliveryService

  async onShipmentDelivered(shipmentId: string) {
    const stops = await this.prisma.runStop.findMany({
      where: { shipmentId, type: StopType.BUYER_DROPOFF, status: { in: OPEN_STOP } },
      select: { id: true, runId: true },
    });
    const now = new Date();
    for (const s of stops) {
      await this.prisma.runStop.update({ where: { id: s.id }, data: { status: StopStatus.DONE, completedAt: now } });
      await this.maybeComplete(s.runId);
      await this.arrivals.progress(s.runId);
      await this.refreshEtas(s.runId);
    }
  }

  async onShipmentFailed(shipmentId: string, reason: string) {
    const stops = await this.prisma.runStop.findMany({
      where: { shipmentId, type: StopType.BUYER_DROPOFF, status: { in: OPEN_STOP } },
      select: { id: true, runId: true },
    });
    for (const s of stops) {
      await this.prisma.runStop.update({ where: { id: s.id }, data: { status: StopStatus.FAILED, failReason: reason, completedAt: new Date() } });
      await this.maybeComplete(s.runId);
      await this.arrivals.progress(s.runId);
    }
  }

  /** Recojo prioritario: la parada de la tienda queda hecha. */
  async onPriorityPickedUp(shipmentId: string) {
    const stops = await this.prisma.runStop.findMany({
      where: { type: StopType.STORE_PICKUP, status: { in: OPEN_STOP }, run: { type: RunType.PRIORITY, status: { in: ACTIVE_RUN_STATUSES }, stops: { some: { shipmentId } } } },
      select: { id: true, runId: true },
    });
    for (const s of stops) {
      await this.prisma.runStop.update({ where: { id: s.id }, data: { status: StopStatus.DONE, completedAt: new Date() } });
      await this.refreshEtas(s.runId);
    }
  }

  /**
   * Cierra la ruta si no queda nada pendiente. Recojo: además, todo lo
   * recogido debe haberse recibido en el depósito (no queda PICKED_UP).
   */
  async maybeComplete(runId: string) {
    const run = await this.prisma.deliveryRun.findUnique({ where: { id: runId }, include: { stops: { select: { id: true, type: true, status: true } } } });
    if (!run || !ACTIVE_RUN_STATUSES.includes(run.status)) return false;
    const open = run.stops.filter((s) => s.type !== StopType.WAREHOUSE && OPEN_STOP.includes(s.status));
    if (open.length) return false;
    if (run.type === RunType.PICKUP) {
      const inHands = await this.prisma.orderTicket.count({
        where: { pickupStop: { runId }, deliveryStatus: DeliveryStatus.PICKED_UP, paymentStatus: PaymentStatus.HELD_IN_ESCROW },
      });
      if (inHands > 0) return false;
    }
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.runStop.updateMany({ where: { runId, type: StopType.WAREHOUSE, status: { in: OPEN_STOP } }, data: { status: StopStatus.DONE, completedAt: now } }),
      this.prisma.deliveryRun.updateMany({ where: { id: runId, status: { in: ACTIVE_RUN_STATUSES } }, data: { status: RunStatus.COMPLETED, completedAt: now } }),
    ]);
    return true;
  }

  /**
   * Recalcula los ETA de las paradas abiertas desde ahora (o desde la última
   * posición conocida) con los tramos planificados.
   */
  async refreshEtas(runId: string, from?: { lat: number; lng: number } | null) {
    const stops = await this.prisma.runStop.findMany({ where: { runId }, orderBy: { sequence: 'asc' } });
    const open = stops.filter((s) => OPEN_STOP.includes(s.status));
    if (!open.length) return;
    let t = Date.now();
    let firstLeg = open[0].legDurationS ?? 0;
    const origin = from ?? null;
    if (origin) {
      const dest = toLatLng(open[0].lat, open[0].lng);
      if (dest) firstLeg = (await this.routing.eta(origin, dest)).durationS;
    }
    const updates: Prisma.PrismaPromise<unknown>[] = [];
    open.forEach((s, i) => {
      t += (i === 0 ? firstLeg : s.legDurationS ?? 0) * 1000;
      updates.push(this.prisma.runStop.update({ where: { id: s.id }, data: { etaAt: new Date(t) } }));
      t += STOP_SERVICE_SECONDS * 1000;
    });
    await this.prisma.$transaction(updates);
  }

  // ---------------------------------------------------------------- prioritario

  /**
   * Ruta de un envío prioritario (tienda → comprador) para rastreo, ETA y
   * avisos de llegada. Se crea al tomar el envío.
   */
  async createPriorityRun(shipmentId: string, riderId: string) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: { orders: { where: { paymentStatus: { not: PaymentStatus.AWAITING_QR } }, include: { product: { select: { seller: true } } } } },
    });
    // Prioritario (o envío viejo sin depósito, que sigue el mismo circuito directo)
    if (!shipment || (shipment.deliveryType !== DeliveryType.PRIORITY && shipment.originWarehouseId)) return null;
    const seller = shipment.orders[0]?.product.seller;
    const store = seller ? toLatLng(seller.pickupLat, seller.pickupLng) : null;
    const buyer = toLatLng(shipment.dropoffLat, shipment.dropoffLng);
    const points = [store, buyer].filter((p): p is { lat: number; lng: number } => !!p);
    const path = points.length === 2 ? await this.routing.route(points) : null;
    const now = Date.now();
    const pickupEta = new Date(now + 15 * 60 * 1000);
    const dropLeg = path?.value.legs[0]?.durationS ?? null;
    const run = await this.prisma.deliveryRun.create({
      data: {
        type: RunType.PRIORITY,
        status: RunStatus.IN_PROGRESS,
        riderId,
        serviceDate: boliviaClock().date,
        provider: path?.provider ?? this.routing.providerName,
        geometry: (path?.value.geometry as any) ?? Prisma.DbNull,
        distanceM: path?.value.distanceM ?? null,
        durationS: path?.value.durationS ?? null,
        assignedAt: new Date(now),
        startedAt: new Date(now),
        plannedStartAt: new Date(now),
        estimatedEndAt: dropLeg != null ? new Date(pickupEta.getTime() + (2 * STOP_SERVICE_SECONDS + dropLeg) * 1000) : null,
        stops: {
          create: [
            ...(seller
              ? [{
                  sequence: 1,
                  type: StopType.STORE_PICKUP,
                  sellerId: seller.id,
                  lat: seller.pickupLat ?? 0,
                  lng: seller.pickupLng ?? 0,
                  zoneId: seller.pickupZoneId,
                  etaAt: pickupEta,
                }]
              : []),
            {
              sequence: 2,
              type: StopType.BUYER_DROPOFF,
              shipmentId,
              lat: shipment.dropoffLat ?? 0,
              lng: shipment.dropoffLng ?? 0,
              zoneId: shipment.dropoffZoneId,
              legDurationS: dropLeg,
              legDistanceM: path?.value.legs[0]?.distanceM ?? null,
              etaAt: dropLeg != null ? new Date(pickupEta.getTime() + (STOP_SERVICE_SECONDS + dropLeg) * 1000) : null,
            },
          ],
        },
      },
    });
    return run;
  }

  /** Cierra las rutas prioritarias abiertas de un envío (reasignación del admin). */
  async cancelPriorityRuns(shipmentId: string) {
    await this.prisma.deliveryRun.updateMany({
      where: { type: RunType.PRIORITY, status: { in: OPEN_RUN_STATUSES }, stops: { some: { shipmentId } } },
      data: { status: RunStatus.CANCELLED, cancelledAt: new Date() },
    });
  }

  // ---------------------------------------------------------------------- admin

  async adminList(q: { warehouseId?: string; status?: RunStatus; type?: RunType; date?: string; page?: number; limit?: number }) {
    const page = q.page ?? 1;
    const limit = Math.min(q.limit ?? 20, 100);
    const where: Prisma.DeliveryRunWhereInput = {
      ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.type ? { type: q.type } : {}),
      ...(q.date ? { serviceDate: new Date(`${q.date}T00:00:00.000Z`) } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.deliveryRun.count({ where }),
      this.prisma.deliveryRun.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit, include: RUN_INCLUDE }),
    ]);
    return { data: rows.map((r) => shapeRun(r, { list: true })), total, page, limit };
  }

  /** Tipo de cada ruta (para asignar las generadas a mano al turno que corresponde). */
  async runTypes(runIds: string[]) {
    if (!runIds.length) return [] as { id: string; type: RunType }[];
    return this.prisma.deliveryRun.findMany({ where: { id: { in: runIds } }, select: { id: true, type: true } });
  }

  async adminGet(runId: string) {
    return shapeRun(await this.loadRun(runId));
  }

  /** Reasigna una ruta que todavía no salió (o la libera con riderId null). */
  async adminReassign(runId: string, riderId: string | null) {
    const run = await this.prisma.deliveryRun.findUnique({ where: { id: runId }, include: { warehouse: true } });
    if (!run) throw new NotFoundException('Ruta no encontrada');
    if (run.status !== RunStatus.PLANNED && run.status !== RunStatus.ASSIGNED) throw new BadRequestException('Solo se reasigna una ruta que todavía no salió');
    if (riderId) {
      const rider = await this.prisma.deliveryProfile.findUnique({ where: { id: riderId } });
      if (!rider || rider.deletedAt || !rider.isVerified || !rider.isActive) throw new BadRequestException('El repartidor no existe, no está verificado o está inactivo');
      if (run.warehouse && zoneKey(rider.department, rider.city) !== run.warehouse.zone) throw new BadRequestException('El repartidor no opera en la zona del depósito');
    }
    await this.prisma.deliveryRun.update({
      where: { id: runId },
      data: riderId ? { riderId, status: RunStatus.ASSIGNED, assignedAt: new Date() } : { riderId: null, status: RunStatus.PLANNED, assignedAt: null },
    });
    if (riderId) {
      const rider = await this.prisma.deliveryProfile.findUnique({ where: { id: riderId }, select: { userId: true } });
      await this.notify(rider?.userId, 'Ruta asignada', 'Se te asignó una ruta de reparto.', `/delivery/runs/${runId}`);
    }
    return this.adminGet(runId);
  }

  /** Cancela una ruta que no salió: sus pedidos y envíos vuelven al pool de generación. */
  async adminCancel(runId: string) {
    const run = await this.prisma.deliveryRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('Ruta no encontrada');
    if (run.status !== RunStatus.PLANNED && run.status !== RunStatus.ASSIGNED) throw new BadRequestException('Solo se cancela una ruta que todavía no salió');
    const loaded = await this.prisma.runStop.count({ where: { runId, shipment: { status: DeliveryStatus.IN_TRANSIT } } });
    if (loaded) throw new BadRequestException('La ruta ya tiene paquetes cargados: descárgalos antes de cancelarla');
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.orderTicket.updateMany({ where: { pickupStop: { runId }, deliveryStatus: DeliveryStatus.READY_FOR_PICKUP }, data: { pickupStopId: null } }),
      this.prisma.runStop.updateMany({ where: { runId, status: { in: OPEN_STOP } }, data: { status: StopStatus.SKIPPED, failReason: 'Ruta cancelada' } }),
      this.prisma.deliveryRun.update({ where: { id: runId }, data: { status: RunStatus.CANCELLED, cancelledAt: now } }),
    ]);
    return { message: 'Ruta cancelada. Sus pedidos entrarán en la próxima generación.' };
  }
}
