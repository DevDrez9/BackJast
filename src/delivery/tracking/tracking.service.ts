import { DeliveryCron } from '../../config/delivery-cron';
import { ForbiddenException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, Optional } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { DeliveryStatus, Role, RunStatus, RunType, StopStatus, StopType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { RealtimeHub } from '../../common/realtime/realtime-hub.service';
import { findStoreForUser } from '../../common/utils/store-access.util';
import { resolveDisplayName } from '../../users/display-name.util';
import { CustodyService } from '../custody/custody.service';
import { RoutingService } from '../routing/routing.service';
import { haversineM, toLatLng } from '../routing/geo.util';
import { ACTIVE_RUN_STATUSES, OPEN_RUN_STATUSES } from '../runs/runs.service';
import { zoneKey } from '../zones';
import { ArrivalNotifier } from './arrival-notifier.service';
import { boliviaClock, boliviaDayLabel, isoDay } from '../warehouses/route-window.util';
import { isShiftOn } from '../shifts/shift-time.util';

export interface LocationPoint {
  lat: number;
  lng: number;
  accuracy?: number | null;
  heading?: number | null;
  speed?: number | null;
  /** epoch ms en que el teléfono tomó la posición */
  ts?: number | null;
}

export interface LivePosition extends Required<Omit<LocationPoint, 'ts'>> {
  ts: number;
  riderId: string;
  runId: string | null;
}

/** Cache corto del mapa del admin (el panel refresca cada 10 s). */
const ADMIN_MAP_CACHE_MS = Number(process.env.ADMIN_MAP_CACHE_MS) || 5000;
// Si hay un mapa calculado hace menos de esto se responde al instante y se refresca en segundo plano
const ADMIN_MAP_STALE_MS = Number(process.env.ADMIN_MAP_STALE_MS) || 60_000;
const ADMIN_MAP_MAX_RUNS = Number(process.env.ADMIN_MAP_MAX_RUNS) || 100;
const LIVE_TTL_S = 120;
const SAMPLE_EVERY_MS = 30_000;
const SAMPLE_EVERY_M = 50;
const EMIT_EVERY_MS = 5_000;
const MAX_SPEED_MS = 55; // ~200 km/h: saltos más rápidos se descartan
export const NEAR_METERS = Number(process.env.ARRIVAL_NEAR_METERS) || 500;
export const NEAR_SECONDS = Number(process.env.ARRIVAL_NEAR_SECONDS) || 300;
export const ARRIVED_METERS = Number(process.env.ARRIVAL_ARRIVED_METERS) || 100;
export const TRACK_RETENTION_DAYS = Number(process.env.TRACK_RETENTION_DAYS) || 60;

const OPEN_STOP: StopStatus[] = [StopStatus.PENDING, StopStatus.ARRIVED];
export const shipmentRoom = (id: string) => `shipment:${id}`;

/**
 * Rastreo en tiempo real:
 * - El repartidor manda su posición (socket `riderLocation` o POST /delivery/location en lotes).
 * - La última posición vive en Redis (TTL 2 min = "desconectado"); se guarda un
 *   punto en la base cada ~30 s / 50 m como respaldo para disputas.
 * - Se emite `riderLocationUpdated` (máx. cada 5 s) a quien corresponde:
 *   la TIENDA mientras su recojo es la siguiente parada y el COMPRADOR cuando
 *   su entrega es la siguiente. Termina al entregar.
 * - Con cada posición se evalúan los avisos de "cerca" y "llegó".
 */
@Injectable()
export class TrackingService implements OnApplicationBootstrap {
  private readonly logger = new Logger(TrackingService.name);

  /**
   * B7 del 04-11: el primer GET /admin/delivery/map después de arrancar
   * esperaba la consulta completa. Se precalcula el mapa general al iniciar
   * (en segundo plano; ADMIN_MAP_WARMUP=false lo apaga).
   */
  onApplicationBootstrap() {
    if (process.env.ADMIN_MAP_WARMUP === 'false' || process.env.NODE_ENV === 'test') return;
    const t = setTimeout(() => this.refreshAdminMap('|', {}).catch(() => undefined), 3000);
    t.unref?.();
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly routing: RoutingService,
    private readonly arrivals: ArrivalNotifier,
    private readonly custody: CustodyService,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  private posKey = (riderId: string) => `rider:pos:${riderId}`;
  private sampleKey = (riderId: string) => `rider:sample:${riderId}`;
  private onlineKey = (zone: string) => `riders:online:${zone}`;

  /** Posiciones del repartidor (en orden). Devuelve cuántas se aceptaron. */
  async ingest(userId: string, points: LocationPoint[]) {
    const rider = await this.prisma.deliveryProfile.findUnique({ where: { userId } });
    if (!rider || rider.deletedAt || !rider.isActive || !rider.isVerified) throw new ForbiddenException('No eres repartidor');
    // La ruta EN CURSO (con varias asignadas, `startedAt desc` ponía primero las
    // que no empezaron —NULLS FIRST en Postgres— y el rastreo iba a otra ruta);
    // si no hay, la próxima asignada
    const runInclude = { stops: { where: { status: { in: OPEN_STOP } }, orderBy: { sequence: 'asc' as const } } };
    const run =
      (await this.prisma.deliveryRun.findFirst({
        where: { riderId: rider.id, status: RunStatus.IN_PROGRESS },
        orderBy: { startedAt: 'desc' },
        include: runInclude,
      })) ??
      (await this.prisma.deliveryRun.findFirst({
        where: { riderId: rider.id, status: { in: ACTIVE_RUN_STATUSES } },
        orderBy: [{ plannedStartAt: 'asc' }, { createdAt: 'asc' }],
        include: runInclude,
      }));
    // Sin ruta: solo si está en turno (las motos prioritarias en espera mandan
    // su ubicación para que el despacho elija la más cercana)
    if (!run && !(await this.onDutyNow(rider.id))) {
      return { accepted: 0, reason: 'Fuera de turno y sin ruta activa: no se comparte la ubicación' };
    }

    const last = await this.redis.getJson<LivePosition>(this.posKey(rider.id));
    const now = Date.now();
    let accepted = 0;
    let latest: LivePosition | null = last;
    const sorted = [...points].sort((a, b) => (a.ts ?? now) - (b.ts ?? now));
    for (const p of sorted) {
      const ts = Math.min(p.ts ?? now, now);
      if (latest && ts <= latest.ts) continue; // viejo o repetido
      if (now - ts > 10 * 60 * 1000) continue; // más de 10 min: descartado
      if (latest) {
        const dt = (ts - latest.ts) / 1000;
        if (dt > 0 && haversineM(latest, p) / dt > MAX_SPEED_MS) continue; // salto imposible
      }
      latest = {
        riderId: rider.id,
        runId: run?.id ?? null,
        lat: p.lat,
        lng: p.lng,
        accuracy: p.accuracy ?? 0,
        heading: p.heading ?? 0,
        speed: p.speed ?? 0,
        ts,
      };
      accepted++;
      if (run) await this.maybeSample(latest);
    }
    if (!latest || !accepted) return { accepted: 0, reason: 'Posiciones viejas o inválidas' };

    await this.redis.setJson(this.posKey(rider.id), latest, LIVE_TTL_S);
    await this.redis.zadd(this.onlineKey(zoneKey(rider.department, rider.city)), latest.ts, rider.id);
    if (run) await this.process(rider, run, latest);
    return { accepted };
  }

  /** ¿El repartidor está dentro de alguno de sus turnos ahora? */
  private async onDutyNow(profileId: string, now = new Date()) {
    const clock = boliviaClock(now);
    const shifts = await this.prisma.deliveryShift.findMany({
      where: { isActive: true, deletedAt: null, weekdays: { has: clock.weekday }, riders: { some: { deliveryProfileId: profileId } } },
      select: { weekdays: true, startTime: true, endTime: true },
    });
    return shifts.some((s) => isShiftOn(s, now, clock));
  }

  private async maybeSample(pos: LivePosition) {
    const prev = await this.redis.getJson<{ lat: number; lng: number; ts: number }>(this.sampleKey(pos.riderId));
    if (prev && pos.ts - prev.ts < SAMPLE_EVERY_MS && haversineM(prev, pos) < SAMPLE_EVERY_M) return;
    await this.redis.setJson(this.sampleKey(pos.riderId), { lat: pos.lat, lng: pos.lng, ts: pos.ts }, 3600);
    await this.prisma.riderTrackPoint
      .create({
        data: { riderId: pos.riderId, runId: pos.runId, lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy, speed: pos.speed, heading: pos.heading, recordedAt: new Date(pos.ts) },
      })
      .catch((err) => this.logger.warn(`No se pudo guardar el punto de rastreo: ${err.message}`));
  }

  /** Visibilidad, emisión y avisos de llegada para la siguiente parada. */
  private async process(
    rider: { id: string },
    run: { id: string; type: RunType; status: RunStatus; stops: { id: string; runId: string; type: StopType; sellerId: string | null; shipmentId: string | null; lat: any; lng: any; status: StopStatus }[] },
    pos: LivePosition,
  ) {
    const next = run.stops.find((s) => s.type !== StopType.WAREHOUSE);
    if (!next) return;
    const target = toLatLng(next.lat, next.lng);
    if (!target) return;
    const distanceM = Math.round(haversineM(pos, target));

    // ETA (cacheado por parada 60 s para no consultar el proveedor en cada ping)
    let eta = await this.redis.getJson<{ durationS: number; distanceM: number }>(`eta:${next.id}`);
    if (!eta || (await this.redis.acquire(`eta:refresh:${next.id}`, 60_000))) {
      eta = await this.routing.eta(pos, target).catch(() => null);
      if (eta) await this.redis.setJson(`eta:${next.id}`, eta, 120);
    }
    const etaSeconds = eta?.durationS ?? null;

    if (run.status === RunStatus.IN_PROGRESS) {
      if (distanceM <= ARRIVED_METERS) await this.arrivals.arrived(next);
      else if (distanceM <= NEAR_METERS || (etaSeconds != null && etaSeconds <= NEAR_SECONDS)) await this.arrivals.near(next, etaSeconds);
    }

    if (!this.realtime || !(await this.redis.acquire(`rider:emit:${rider.id}`, EMIT_EVERY_MS))) return;
    const payload = {
      runId: run.id,
      stopId: next.id,
      lat: pos.lat,
      lng: pos.lng,
      heading: pos.heading,
      speed: pos.speed,
      ts: pos.ts,
      distanceM,
      etaSeconds,
    };
    if (next.type === StopType.STORE_PICKUP && next.sellerId) {
      this.realtime.emitToStore(next.sellerId, 'riderLocationUpdated', { ...payload, type: 'PICKUP' });
    }
    if (next.type === StopType.BUYER_DROPOFF && next.shipmentId) {
      const s = await this.prisma.shipment.findUnique({ where: { id: next.shipmentId }, select: { status: true, buyer: { select: { userId: true } } } });
      if (s?.status === DeliveryStatus.IN_TRANSIT) {
        this.realtime.emitToUser(s.buyer.userId, 'riderLocationUpdated', { ...payload, type: 'DROPOFF', shipmentId: next.shipmentId });
        this.realtime.emitToRoom(shipmentRoom(next.shipmentId), 'riderLocationUpdated', { ...payload, type: 'DROPOFF', shipmentId: next.shipmentId });
      }
    }
  }

  // --------------------------------------------------------------- consulta

  /** ¿Puede ver el rastreo? comprador del envío, tienda con pedidos en él o admin/soporte. */
  async assertCanTrack(userId: string, roles: string[], shipmentId: string) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: { id: true, buyer: { select: { userId: true } }, orders: { select: { product: { select: { sellerId: true } } } } },
    });
    if (!shipment) throw new NotFoundException('Envío no encontrado');
    if (roles.includes(Role.ADMIN) || roles.includes(Role.SUPPORT)) return { shipment, as: 'ADMIN' as const };
    if (shipment.buyer.userId === userId) return { shipment, as: 'BUYER' as const };
    const store = await findStoreForUser(this.prisma, userId);
    if (store && shipment.orders.some((o) => o.product.sellerId === store.sellerId)) return { shipment, as: 'STORE' as const, sellerId: store.sellerId };
    throw new ForbiddenException('No tienes acceso a este envío');
  }

  /** Estado del envío, línea de tiempo, repartidor, posición (si corresponde), ETA y paradas que faltan. */
  async shipmentTracking(userId: string, roles: string[], shipmentId: string) {
    const access = await this.assertCanTrack(userId, roles, shipmentId);
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        id: true,
        status: true,
        deliveryType: true,
        isIntercity: true,
        estimatedDispatchDate: true,
        receptionFrom: true,
        receptionTo: true,
        deliveredAt: true,
        carrierName: true,
        carrierTrackingCode: true,
        dropoffLat: true,
        dropoffLng: true,
        dropoffDelivery: { select: { id: true, vehicleType: true, licensePlate: true, user: { select: { displayName: true, email: true, phone: true } } } },
      },
    });
    const timeline = await this.custody.timeline(shipmentId);

    // Ruta abierta que incluye este envío (entrega) o, para la tienda, su recojo
    const stop = await this.prisma.runStop.findFirst({
      where:
        access.as === 'STORE'
          ? {
              sellerId: access.sellerId,
              type: StopType.STORE_PICKUP,
              status: { in: OPEN_STOP },
              run: { status: { in: ACTIVE_RUN_STATUSES } },
              OR: [{ orders: { some: { shipmentId } } }, { run: { stops: { some: { shipmentId } } } }],
            }
          : { shipmentId, type: StopType.BUYER_DROPOFF, status: { in: OPEN_STOP }, run: { status: { in: ACTIVE_RUN_STATUSES } } },
      include: { run: { include: { stops: { where: { status: { in: OPEN_STOP }, type: { not: StopType.WAREHOUSE } }, orderBy: { sequence: 'asc' }, select: { id: true } } } } },
    });

    let live: { lat: number; lng: number; ts: number; heading: number | null } | null = null;
    let stopsAway: number | null = null;
    if (stop) {
      stopsAway = Math.max(0, stop.run.stops.findIndex((s) => s.id === stop.id));
      const isNext = stopsAway === 0;
      const visible = access.as === 'ADMIN' || (isNext && (access.as === 'STORE' || shipment?.status === DeliveryStatus.IN_TRANSIT));
      if (visible && stop.run.riderId) {
        const pos = await this.redis.getJson<LivePosition>(this.posKey(stop.run.riderId));
        if (pos) live = { lat: pos.lat, lng: pos.lng, ts: pos.ts, heading: pos.heading };
      }
    }
    const rider = shipment?.dropoffDelivery;
    return {
      shipmentId,
      status: shipment?.status,
      deliveryType: shipment?.deliveryType,
      isIntercity: shipment?.isIntercity,
      // B4 del 19-11: día de Bolivia como "YYYY-MM-DD" (antes iba "2026-11-20T00:00:00.000Z"
      // y con new Date() en UTC-4 se mostraba el día anterior) y el texto listo («mañana»)
      estimatedDispatchDate: shipment?.estimatedDispatchDate ? isoDay(shipment.estimatedDispatchDate) : null,
      estimatedDispatchLabel: shipment?.estimatedDispatchDate ? boliviaDayLabel(shipment.estimatedDispatchDate) : null,
      receptionWindow: shipment?.receptionFrom && shipment.receptionTo ? { from: shipment.receptionFrom, to: shipment.receptionTo } : null,
      deliveredAt: shipment?.deliveredAt ?? null,
      carrier: shipment?.carrierName ? { name: shipment.carrierName, trackingCode: shipment.carrierTrackingCode } : null,
      rider: rider && shipment?.status === DeliveryStatus.IN_TRANSIT ? { displayName: resolveDisplayName(rider.user), vehicleType: rider.vehicleType, licensePlate: rider.licensePlate, phone: rider.user.phone } : null,
      run: stop ? { id: stop.runId, stopId: stop.id, stopsAway, etaAt: stop.etaAt, geometry: access.as === 'ADMIN' ? stop.run.geometry : null } : null,
      live,
      timeline,
    };
  }

  /**
   * Mapa del admin: repartidores conectados (posición en Redis de los últimos
   * 2 min), rutas abiertas con sus paradas y depósitos de la zona.
   */
  async adminMap(q: { warehouseId?: string; zone?: string }) {
    // El panel lo pide cada 10 s. Con un mapa reciente se responde al instante
    // (stale-while-revalidate) y, si tiene más de ADMIN_MAP_CACHE_MS, se
    // recalcula en segundo plano: el panel nunca espera la consulta (B7).
    const key = `${q.warehouseId ?? ''}|${q.zone ?? ''}`;
    const now = Date.now();
    const hit = this.mapCache.get(key);
    if (hit?.value && now - hit.at < ADMIN_MAP_STALE_MS) {
      if (now - hit.at >= ADMIN_MAP_CACHE_MS) this.refreshAdminMap(key, q);
      return hit.value;
    }
    return this.refreshAdminMap(key, q);
  }

  private readonly mapCache = new Map<string, { at: number; value?: Awaited<ReturnType<TrackingService['buildAdminMap']>> }>();
  private readonly mapInflight = new Map<string, Promise<Awaited<ReturnType<TrackingService['buildAdminMap']>>>>();

  private refreshAdminMap(key: string, q: { warehouseId?: string; zone?: string }) {
    const running = this.mapInflight.get(key);
    if (running) return running;
    const started = Date.now();
    const task = this.buildAdminMap(q)
      .then((value) => {
        this.mapCache.set(key, { at: Date.now(), value });
        const ms = Date.now() - started;
        if (ms > 2000) this.logger.warn(`Mapa del admin (${key || 'todo'}) tardó ${ms} ms: ${value.runs.length} rutas, ${value.riders.length} repartidores`);
        return value;
      })
      .finally(() => this.mapInflight.delete(key));
    // si falla en segundo plano no debe quedar una promesa rechazada sin manejar
    task.catch((err) => this.logger.error(`Mapa del admin (${key || 'todo'}): ${err?.message ?? err}`));
    this.mapInflight.set(key, task);
    if (this.mapCache.size > 50) {
      for (const [k, v] of this.mapCache) if (Date.now() - v.at > ADMIN_MAP_STALE_MS) this.mapCache.delete(k);
    }
    return task;
  }

  private async buildAdminMap(q: { warehouseId?: string; zone?: string }) {
    let zone = q.zone ?? null;
    const warehouses = await this.prisma.warehouse.findMany({ where: { isActive: true, ...(q.warehouseId ? { id: q.warehouseId } : zone ? { zone } : {}) } });
    if (q.warehouseId && warehouses[0]) zone = warehouses[0].zone;
    const zones = zone ? [zone] : [...new Set(warehouses.map((w) => w.zone))];

    const since = Date.now() - LIVE_TTL_S * 1000;
    // Repartidores conectados y rutas abiertas en paralelo (antes: una zona tras otra y luego las rutas).
    const ridersTask = (async () => {
      const perZone = await Promise.all(
        zones.map(async (z) => {
          await this.redis.zremRangeByScore(this.onlineKey(z), '-inf', since);
          const ids = await this.redis.zrangeByScore(this.onlineKey(z), since);
          return ids.length ? this.redis.mgetJson<LivePosition>(ids.map((id) => this.posKey(id))) : [];
        }),
      );
      const positions = perZone.flat().filter((p): p is LivePosition => !!p);
      if (!positions.length) return [];
      const profiles = await this.prisma.deliveryProfile.findMany({
        where: { id: { in: [...new Set(positions.map((p) => p.riderId))] } },
        select: { id: true, user: { select: { displayName: true, email: true } } },
      });
      const byId = new Map(profiles.map((x) => [x.id, x.user]));
      return positions.map((p) => ({ ...p, displayName: resolveDisplayName(byId.get(p.riderId)) }));
    })();
    const runsTask = this.prisma.deliveryRun.findMany({
      where: { status: { in: OPEN_RUN_STATUSES }, ...(q.warehouseId ? { warehouseId: q.warehouseId } : zone ? { OR: [{ warehouse: { zone } }, { type: RunType.PRIORITY }] } : {}) },
      select: {
        id: true,
        type: true,
        status: true,
        riderId: true,
        warehouseId: true,
        distanceM: true,
        durationS: true,
        stops: { orderBy: { sequence: 'asc' }, select: { id: true, sequence: true, type: true, status: true, lat: true, lng: true, etaAt: true, shipmentId: true, sellerId: true } },
      },
      // Las que están en curso primero: si hay más de ADMIN_MAP_MAX_RUNS, las que se ven son las que importan
      orderBy: [{ status: 'desc' }, { createdAt: 'desc' }],
      take: ADMIN_MAP_MAX_RUNS,
    });
    const [riders, runs] = await Promise.all([ridersTask, runsTask]);
    return { warehouses, riders, runs };
  }

  /** Purga de puntos viejos (respaldo de disputas: TRACK_RETENTION_DAYS días). */
  @DeliveryCron(CronExpression.EVERY_DAY_AT_4AM)
  async purgeOldPoints() {
    const limit = new Date(Date.now() - TRACK_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const res = await this.prisma.riderTrackPoint.deleteMany({ where: { recordedAt: { lt: limit } } });
    if (res.count) this.logger.log(`Puntos de rastreo purgados: ${res.count}`);
  }
}
