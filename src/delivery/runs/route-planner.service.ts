import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';

/** Otra generación de rutas del mismo depósito sigue en curso. */
export class RoutesGenerationBusyException extends BadRequestException {
  constructor() {
    super('Ya se están generando rutas para este depósito, espera un momento');
  }
}
import { DeliveryStatus, DeliveryType, PaymentStatus, Prisma, RunStatus, RunType, StopStatus, StopType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { RedisService } from '../../common/redis/redis.service';
import { RoutingService } from '../routing/routing.service';
import { MAPBOX_V1_MAX_STOPS } from '../routing/mapbox-routing.provider';
import { sweepClusters, toLatLng } from '../routing/geo.util';
import { FleetStop, LatLng, OptimizedRoute } from '../routing/routing.types';
import {
  boliviaClock,
  boliviaInstant,
  isWithinDeliveryWindow,
  isWithinRouteWindow,
  isoDay,
} from '../warehouses/route-window.util';
import { OPEN_RUN_STATUSES, STOP_SERVICE_SECONDS } from './runs.service';
import { TimeWindow, byWindowEnd, groupByZone, scheduleRoute } from './schedule.util';

const OPEN_STOP: StopStatus[] = [StopStatus.PENDING, StopStatus.ARRIVED];

interface PlannedStop extends LatLng {
  id: string; // sellerId (recojo) o shipmentId (entrega)
  size: number;
  zoneId: string | null;
  orderIds: string[];
  /** Entrega: horario de recepción del comprador para el día de servicio */
  window?: TimeWindow | null;
}

interface PlannedRoute {
  route: OptimizedRoute;
  stops: PlannedStop[];
  zoneId: string | null;
}

export interface GenerationResult {
  warehouseId: string;
  serviceDate: string;
  provider: 'MAPBOX' | 'LOCAL';
  pickupRuns: number;
  deliveryRuns: number;
  pickupStops: number;
  deliveryStops: number;
  /** Rutas creadas (las asigna ShiftsService a los repartidores del turno) */
  runIds: string[];
  /** Rutas por zona: cuántas rutas y paradas salieron en cada zona */
  zones: { zoneId: string | null; runs: number; stops: number }[];
  /** Paradas que no se rutearon */
  skipped: {
    storesWithoutLocation: string[];
    shipmentsWithoutLocation: string[];
    /** Envíos cuyo horario de recepción ya pasó hoy: salen en el reparto del próximo día hábil */
    outsideReceptionWindow: string[];
  };
  message: string;
}

type WarehouseRow = Prisma.WarehouseGetPayload<{}>;

export interface GenerateOptions {
  actorUserId?: string | null;
  /** Corrida automática (turnos): no valida la ventana del depósito */
  auto?: boolean;
  types?: RunType[];
  /** Turno de una zona: solo tiendas (recojo) o compradores (entrega) de esa zona. null = toda la ciudad */
  zoneId?: string | null;
  /** Turno que genera las rutas (queda en DeliveryRun.shiftId) */
  shiftId?: string | null;
  /** Salida planificada (inicio del turno) */
  startAt?: Date;
  /**
   * Repartidores del turno (19-11: 2 vehículos de entrega por ciudad). Si salen
   * menos rutas que repartidores, la zona más cargada se parte para que todos
   * tengan ruta. Sin valor = como antes (solo el tope de paradas del depósito).
   */
  minRuns?: number;
}

/**
 * Genera las rutas estándar de un depósito, agrupadas por ZONA (las escribe el
 * admin con su color). Desde el 05-11 las corridas automáticas las dispara el
 * horario de TURNOS (ShiftsService: un turno de recojo o de entrega por ciudad
 * y zona) y las rutas se asignan solas a los repartidores del turno. La
 * generación manual del operador sigue disponible dentro del horario del depósito:
 * - RECOJO, en la MAÑANA (routeWindowStart – routeCutoff, 08:00–13:00): depósito
 *   → tiendas de una misma zona con pedidos listos → depósito. En el corte un
 *   cron genera la última ronda.
 * - ENTREGA, en la TARDE (deliveryWindowStart – deliveryWindowEnd, 14:00–19:00):
 *   depósito → compradores de una misma zona, ordenados para llegar dentro del
 *   horario de recepción de cada comprador. Al empezar el reparto un cron
 *   genera la ronda con todo lo que está en el depósito.
 * Cada ruta guarda su salida planificada, el ETA de cada parada y el fin
 * estimado (tiempo estimado de recorrido).
 */
@Injectable()
export class RoutePlannerService {
  private readonly logger = new Logger(RoutePlannerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: RoutingService,
    private readonly notifications: NotificationsService,
    private readonly redis: RedisService,
  ) {}

  private maxStops(w: WarehouseRow) {
    const v1Limit = this.routing.providerName === 'MAPBOX' ? MAPBOX_V1_MAX_STOPS : Number.MAX_SAFE_INTEGER;
    return Math.max(1, Math.min(w.maxStopsPerRun, v1Limit));
  }

  /** Pedidos listos para recoger, agrupados por tienda (una parada por tienda). */
  private async pickupCandidates(w: WarehouseRow, zoneId?: string | null) {
    const orders = await this.prisma.orderTicket.findMany({
      where: {
        deliveryStatus: DeliveryStatus.READY_FOR_PICKUP,
        paymentStatus: PaymentStatus.HELD_IN_ESCROW,
        pickupStopId: null,
        deletedAt: null,
        shipment: { originWarehouseId: w.id, deliveryType: DeliveryType.STANDARD },
        // Turno de una zona: solo las tiendas de esa zona
        ...(zoneId ? { product: { seller: { pickupZoneId: zoneId } } } : {}),
      },
      select: {
        id: true,
        product: { select: { seller: { select: { id: true, storeName: true, pickupLat: true, pickupLng: true, pickupZoneId: true } } } },
      },
    });
    const bySeller = new Map<string, PlannedStop>();
    const withoutLocation = new Set<string>();
    for (const o of orders) {
      const s = o.product.seller;
      const pos = toLatLng(s.pickupLat, s.pickupLng);
      if (!pos) {
        withoutLocation.add(s.storeName);
        continue;
      }
      const stop = bySeller.get(s.id) ?? { id: s.id, ...pos, size: 0, zoneId: s.pickupZoneId ?? null, orderIds: [] };
      stop.size += 1;
      stop.orderIds.push(o.id);
      bySeller.set(s.id, stop);
    }
    return { stops: [...bySeller.values()], withoutLocation: [...withoutLocation] };
  }

  /**
   * Envíos consolidados en el depósito sin ruta de entrega abierta. Los que
   * tienen un horario de recepción que ya terminó (respecto de la salida) se
   * dejan para el próximo reparto.
   */
  private async deliveryCandidates(w: WarehouseRow, serviceDate: Date, startAt: Date, zoneId?: string | null) {
    const shipments = await this.prisma.shipment.findMany({
      where: {
        deliveryType: DeliveryType.STANDARD,
        // Turno de una zona: solo los compradores de esa zona
        ...(zoneId ? { dropoffZoneId: zoneId } : {}),
        OR: [
          { status: DeliveryStatus.AT_WAREHOUSE, isIntercity: false, originWarehouseId: w.id },
          { status: DeliveryStatus.AT_DEST_CITY, isIntercity: true, destWarehouseId: w.id },
        ],
        runStops: { none: { type: StopType.BUYER_DROPOFF, status: { in: OPEN_STOP }, run: { status: { in: OPEN_RUN_STATUSES } } } },
      },
      select: {
        id: true,
        dropoffLat: true,
        dropoffLng: true,
        dropoffZoneId: true,
        receptionFrom: true,
        receptionTo: true,
        orders: { where: { paymentStatus: PaymentStatus.HELD_IN_ESCROW }, select: { id: true } },
      },
    });
    const stops: PlannedStop[] = [];
    const withoutLocation: string[] = [];
    const outsideWindow: string[] = [];
    for (const s of shipments) {
      if (!s.orders.length) continue;
      const pos = toLatLng(s.dropoffLat, s.dropoffLng);
      if (!pos) {
        withoutLocation.push(s.id);
        continue;
      }
      let window: TimeWindow | null = null;
      if (s.receptionFrom && s.receptionTo) {
        window = { fromAt: boliviaInstant(serviceDate, s.receptionFrom), toAt: boliviaInstant(serviceDate, s.receptionTo) };
        if (window.toAt.getTime() <= startAt.getTime()) {
          outsideWindow.push(s.id);
          continue;
        }
      }
      stops.push({ id: s.id, ...pos, size: s.orders.length, zoneId: s.dropoffZoneId ?? null, orderIds: s.orders.map((o) => o.id), window });
    }
    return { stops, withoutLocation, outsideWindow };
  }

  /** Agrupa y ordena las paradas en rutas (Mapbox v2 si está habilitado, si no barrido + v1/local). */
  private async plan(w: WarehouseRow, stops: PlannedStop[], roundtrip: boolean, maxStopsOverride?: number) {
    const depot = { lat: Number(w.lat), lng: Number(w.lng) };
    const maxStops = maxStopsOverride ? Math.max(1, Math.min(this.maxStops(w), maxStopsOverride)) : this.maxStops(w);
    const fleet = this.routing.provider.planFleet;
    if (fleet && stops.length) {
      try {
        const vehicles = Array.from({ length: Math.ceil(stops.length / maxStops) + 1 }, (_, i) => ({ id: `v${i + 1}`, capacity: w.maxPackagesPerRun }));
        const plan = await fleet.call(this.routing.provider, depot, stops as FleetStop[], vehicles, { returnToDepot: roundtrip });
        if (plan) {
          return {
            provider: 'MAPBOX' as const,
            ref: plan.ref,
            routes: plan.routes.map((r) => ({ route: r.route, stops: r.route.order.map((id) => stops.find((s) => s.id === id)!) })),
          };
        }
      } catch (err) {
        this.logger.warn(`Optimization v2 falló, se agrupa localmente: ${(err as Error).message}`);
      }
    }
    const clusters = sweepClusters(depot, stops, maxStops, w.maxPackagesPerRun);
    const routes: { route: OptimizedRoute; stops: PlannedStop[] }[] = [];
    let provider: 'MAPBOX' | 'LOCAL' = this.routing.providerName;
    for (const c of clusters) {
      const { value, provider: used } = await this.routing.optimize(depot, c, roundtrip);
      if (used === 'LOCAL') provider = 'LOCAL';
      routes.push({ route: value, stops: value.order.map((id) => c.find((s) => s.id === id)!) });
    }
    return { provider, ref: null as string | null, routes };
  }

  /** Ruteo por zonas: cada zona se planifica por separado (una o más rutas por zona). */
  private async planByZone(w: WarehouseRow, stops: PlannedStop[], roundtrip: boolean, minRuns = 1) {
    let provider: 'MAPBOX' | 'LOCAL' = this.routing.providerName;
    let ref: string | null = null;
    let routes: PlannedRoute[] = [];
    const groups = [...groupByZone(stops)];
    for (const [zoneId, group] of groups) {
      const planned = await this.plan(w, group, roundtrip);
      if (planned.provider === 'LOCAL') provider = 'LOCAL';
      ref = ref ?? planned.ref;
      for (const r of planned.routes) routes.push({ ...r, zoneId });
    }
    // 19-11: con 2 vehículos de entrega y una sola ruta, el segundo quedaba sin
    // trabajo. Se parte la zona más cargada hasta tener una ruta por repartidor.
    const missing = minRuns - routes.length;
    if (missing > 0 && stops.length >= minRuns && groups.length) {
      const [zoneId, group] = [...groups].sort((a, b) => b[1].length - a[1].length)[0];
      const current = routes.filter((r) => r.zoneId === zoneId).length;
      const target = Math.min(group.length, current + missing);
      if (target > current) {
        const replanned = await this.plan(w, group, roundtrip, Math.ceil(group.length / target));
        if (replanned.provider === 'LOCAL') provider = 'LOCAL';
        routes = [...routes.filter((r) => r.zoneId !== zoneId), ...replanned.routes.map((r) => ({ ...r, zoneId }))];
      }
    }
    return { provider, ref, routes };
  }

  /**
   * Entrega: si el orden más corto deja compradores fuera de su horario, se
   * prueba el orden por fin de horario y se queda el que llega tarde a menos
   * compradores (a igualdad, el más corto).
   */
  private async fitReceptionWindows(w: WarehouseRow, planned: PlannedRoute, startAt: Date): Promise<PlannedRoute> {
    if (!planned.stops.some((s) => s.window)) return planned;
    const current = scheduleRoute(startAt, planned.stops, planned.route.legs, STOP_SERVICE_SECONDS);
    if (current.late === 0) return planned;
    const ordered = byWindowEnd(planned.stops);
    if (ordered.every((s, i) => s.id === planned.stops[i].id)) return planned;
    const depot = { lat: Number(w.lat), lng: Number(w.lng) };
    const { value } = await this.routing.route([depot, ...ordered, depot]);
    const legs = value.legs.slice(0, ordered.length);
    const alt = scheduleRoute(startAt, ordered, legs, STOP_SERVICE_SECONDS);
    if (alt.late < current.late || (alt.late === current.late && alt.totalS < current.totalS)) {
      return {
        zoneId: planned.zoneId,
        stops: ordered,
        route: {
          order: ordered.map((s) => s.id),
          legs,
          returnLeg: value.legs[ordered.length] ?? null,
          geometry: value.geometry,
          distanceM: value.distanceM,
          durationS: value.durationS,
        },
      };
    }
    return planned;
  }

  /** Persiste una ruta con sus paradas, ETAs (con esperas por horario) y fin estimado. */
  private async persist(
    w: WarehouseRow,
    type: RunType,
    planned: PlannedRoute,
    meta: { provider: string; ref: string | null; actorUserId: string | null; serviceDate: Date; startAt: Date; shiftId?: string | null },
  ) {
    const schedule = scheduleRoute(meta.startAt, planned.stops, planned.route.legs, STOP_SERVICE_SECONDS);
    const stopsData: Prisma.RunStopCreateWithoutRunInput[] = planned.stops.map((s, i) => {
      const leg = planned.route.legs[i] ?? { durationS: 0, distanceM: 0 };
      return {
        sequence: i + 1,
        type: type === RunType.PICKUP ? StopType.STORE_PICKUP : StopType.BUYER_DROPOFF,
        ...(type === RunType.PICKUP ? { seller: { connect: { id: s.id } } } : { shipment: { connect: { id: s.id } } }),
        ...(s.zoneId ? { zone: { connect: { id: s.zoneId } } } : {}),
        lat: s.lat,
        lng: s.lng,
        etaAt: schedule.stops[i].etaAt,
        legDurationS: leg.durationS,
        legDistanceM: leg.distanceM,
      };
    });
    const back = planned.route.returnLeg ?? { durationS: 0, distanceM: 0 };
    const backAt = new Date(schedule.lastStopEndAt.getTime() + back.durationS * 1000);
    if (type === RunType.PICKUP) {
      stopsData.push({
        sequence: planned.stops.length + 1,
        type: StopType.WAREHOUSE,
        warehouseId: w.id,
        lat: w.lat,
        lng: w.lng,
        etaAt: backAt,
        legDurationS: back.durationS,
        legDistanceM: back.distanceM,
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const run = await tx.deliveryRun.create({
        data: {
          type,
          status: RunStatus.PLANNED,
          warehouseId: w.id,
          zoneId: planned.zoneId,
          shiftId: meta.shiftId ?? null,
          serviceDate: meta.serviceDate,
          provider: meta.provider,
          optimizationRef: meta.ref,
          geometry: (planned.route.geometry as any) ?? Prisma.DbNull,
          distanceM: planned.route.distanceM,
          durationS: planned.route.durationS,
          plannedStartAt: meta.startAt,
          // Recojo: vuelve al depósito. Entrega: termina en la última parada.
          estimatedEndAt: type === RunType.PICKUP ? backAt : schedule.lastStopEndAt,
          createdById: meta.actorUserId,
          stops: { create: stopsData },
        },
        include: { stops: { select: { id: true, sellerId: true } } },
      });
      if (type === RunType.PICKUP) {
        for (const s of planned.stops) {
          const stop = run.stops.find((x) => x.sellerId === s.id)!;
          // Solo los pedidos que siguen sin ruta (otra generación concurrente no los toma dos veces)
          await tx.orderTicket.updateMany({ where: { id: { in: s.orderIds }, pickupStopId: null }, data: { pickupStopId: stop.id } });
        }
      }
      return run;
    });
  }

  /** Tipos de ruta que se pueden generar ahora (recojo en la mañana, entrega en la tarde). */
  openTypes(w: WarehouseRow, now = new Date()): RunType[] {
    const types: RunType[] = [];
    if (isWithinRouteWindow(w, now)) types.push(RunType.PICKUP);
    if (isWithinDeliveryWindow(w, now)) types.push(RunType.DELIVERY);
    return types;
  }

  /**
   * Genera rutas para un depósito. Manual: el recojo solo en la mañana y la
   * entrega solo en la tarde (sin `types` se generan los que estén abiertos).
   * `auto`: corridas de los crons (corte del recojo / inicio del reparto).
   */
  async generate(warehouseId: string, opts: GenerateOptions = {}): Promise<GenerationResult> {
    const w = await this.prisma.warehouse.findUnique({ where: { id: warehouseId } });
    if (!w || !w.isActive) throw new NotFoundException('Depósito no encontrado');
    const now = new Date();
    let types: RunType[] | null = opts.types?.length ? [...new Set(opts.types)].filter((t) => t !== RunType.PRIORITY) : null;
    if (!opts.auto) {
      const morning = `${w.routeWindowStart} a ${w.routeCutoff}`;
      const afternoon = `${w.deliveryWindowStart} a ${w.deliveryWindowEnd}`;
      if (!types) {
        types = this.openTypes(w, now);
        if (!types.length) {
          throw new BadRequestException(`Fuera de horario: el recojo se rutea en días hábiles de ${morning} y el reparto de ${afternoon} (hora de Bolivia).`);
        }
      }
      if (types.includes(RunType.PICKUP) && !isWithinRouteWindow(w, now)) {
        throw new BadRequestException(`Las rutas de recojo se generan en la mañana: días hábiles de ${morning} (hora de Bolivia). Lo pendiente sale en el corte o el próximo día hábil.`);
      }
      if (types.includes(RunType.DELIVERY) && !isWithinDeliveryWindow(w, now)) {
        throw new BadRequestException(`Las rutas de entrega se generan en la tarde: días hábiles de ${afternoon} (hora de Bolivia).`);
      }
    }
    types = types ?? [RunType.PICKUP, RunType.DELIVERY];
    const lockKey = `routes:generate:${w.id}`;
    const token = await this.redis.lock(lockKey, 120_000);
    if (!token) throw new RoutesGenerationBusyException();
    try {
      return await this.runGeneration(w, types, now, opts);
    } finally {
      await this.redis.unlock(lockKey, token);
    }
  }

  private async runGeneration(w: WarehouseRow, types: RunType[], now: Date, opts: GenerateOptions): Promise<GenerationResult> {
    const serviceDate = boliviaClock(now).date;
    const result: GenerationResult = {
      warehouseId: w.id,
      serviceDate: isoDay(serviceDate),
      provider: this.routing.providerName,
      pickupRuns: 0,
      deliveryRuns: 0,
      pickupStops: 0,
      deliveryStops: 0,
      runIds: [],
      zones: [],
      skipped: { storesWithoutLocation: [], shipmentsWithoutLocation: [], outsideReceptionWindow: [] },
      message: '',
    };
    const countZone = (zoneId: string | null, stops: number) => {
      const z = result.zones.find((x) => x.zoneId === zoneId) ?? (result.zones.push({ zoneId, runs: 0, stops: 0 }), result.zones[result.zones.length - 1]);
      z.runs += 1;
      z.stops += stops;
    };
    const base = { actorUserId: opts.actorUserId ?? null, serviceDate, shiftId: opts.shiftId ?? null };

    if (types.includes(RunType.PICKUP)) {
      const { stops, withoutLocation } = await this.pickupCandidates(w, opts.zoneId);
      result.skipped.storesWithoutLocation = withoutLocation;
      const planned = await this.planByZone(w, stops, true);
      if (planned.provider === 'LOCAL') result.provider = 'LOCAL';
      for (const r of planned.routes) {
        const run = await this.persist(w, RunType.PICKUP, r, { ...base, provider: planned.provider, ref: planned.ref, startAt: opts.startAt ?? now });
        result.runIds.push(run.id);
        result.pickupRuns++;
        result.pickupStops += r.stops.length;
        countZone(r.zoneId, r.stops.length);
      }
    }
    if (types.includes(RunType.DELIVERY)) {
      // El reparto sale al inicio de la tarde (o ahora, si ya empezó)
      // (con turno: al inicio del turno)
      const afternoon = boliviaInstant(serviceDate, w.deliveryWindowStart);
      const startAt = opts.startAt ?? (afternoon.getTime() > now.getTime() ? afternoon : now);
      const { stops, withoutLocation, outsideWindow } = await this.deliveryCandidates(w, serviceDate, startAt, opts.zoneId);
      result.skipped.shipmentsWithoutLocation = withoutLocation;
      result.skipped.outsideReceptionWindow = outsideWindow;
      const planned = await this.planByZone(w, stops, true, opts.minRuns ?? 1);
      if (planned.provider === 'LOCAL') result.provider = 'LOCAL';
      for (const raw of planned.routes) {
        const r = await this.fitReceptionWindows(w, raw, startAt);
        const run = await this.persist(w, RunType.DELIVERY, r, { ...base, provider: planned.provider, ref: planned.ref, startAt });
        result.runIds.push(run.id);
        result.deliveryRuns++;
        result.deliveryStops += r.stops.length;
        countZone(r.zoneId, r.stops.length);
      }
    }
    const total = result.pickupRuns + result.deliveryRuns;
    result.message = total
      ? `Se generaron ${result.pickupRuns} ruta(s) de recojo y ${result.deliveryRuns} de entrega en ${result.zones.length} zona(s)`
      : 'No hay pedidos pendientes para rutear';
    return result;
  }
}
