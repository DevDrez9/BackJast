import { DeliveryCron } from '../../config/delivery-cron';
import { Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { DeliveryStatus, DeliveryType, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { DeliveryService } from '../delivery.service';
import { haversineM, toLatLng } from '../routing/geo.util';
import { ticketCode } from '../../common/utils/display-code.util';
import { resolveDisplayName } from '../../users/display-name.util';
import { boliviaClock, isoDay } from '../warehouses/route-window.util';
import { BUSY_PRIORITY_STATUSES, PRIORITY_BUSY_MAX_HOURS, PriorityAvailability, priorityAvailability } from './shift-queries';

/** Posición en vivo que deja TrackingService (`rider:pos:<DeliveryProfile.id>`). */
interface LivePos {
  lat: number;
  lng: number;
  ts: number;
}

/** Una posición más vieja que esto no cuenta para «la más cercana» (min). */
const POSITION_MAX_AGE_MS = (Number(process.env.PRIORITY_POSITION_MAX_AGE_MIN) || 10) * 60_000;
/** Minutos en cola sin moto tras los que se avisa al admin para que lo asigne a mano. */
const QUEUE_ALERT_MIN = Number(process.env.PRIORITY_QUEUE_ALERT_MIN) || 10;
/**
 * Horas en cola tras las que un prioritario ya NO se asigna solo (B6 del 19-11):
 * al arrancar el servidor, el cron repartió 8 prioritarios de hace 14 días entre
 * las 5 motos de La Paz y a las 13:37 «todas las motos estaban ocupadas» para
 * un pedido nuevo. Un prioritario vencido lo decide el admin (asignarlo a mano).
 */
export const PRIORITY_QUEUE_MAX_HOURS = Number(process.env.PRIORITY_QUEUE_MAX_HOURS) || 4;

/** Filtro de los prioritarios en cola que todavía se despachan solos (listos hace menos de PRIORITY_QUEUE_MAX_HOURS). */
export function freshQueueWhere(now = new Date()): Prisma.ShipmentWhereInput {
  const cutoff = new Date(now.getTime() - PRIORITY_QUEUE_MAX_HOURS * 60 * 60 * 1000);
  return {
    OR: [
      { orders: { some: { readyAt: { gte: cutoff } } } },
      // Envíos sin readyAt (viejos): cuenta la última actualización
      { orders: { every: { readyAt: null } }, updatedAt: { gte: cutoff } },
    ],
  };
}

export type DispatchResult =
  | { assigned: true; riderId: string; distanceM: number | null }
  | { assigned: false; reason: 'NOT_PENDING' | 'NO_SHIFT' | 'NO_FREE_RIDER' | 'BUSY'; detail?: string };

/** «4 motos en turno: 3 ocupadas, 1 inactiva» (para el log y el aviso al admin). */
export function describeAvailability(a: PriorityAvailability): string {
  if (!a.shifts) return 'no hay un turno de motos en curso para esta zona';
  const parts = [`${a.busy} ocupada(s)`];
  if (a.unavailable) parts.push(`${a.unavailable} inactiva(s) o sin verificar`);
  return `${a.onShift} moto(s) en turno: ${parts.join(', ')}`;
}

/**
 * Despacho automático del delivery prioritario: cuando el envío queda listo
 * en la tienda, se asigna a la moto LIBRE más cercana entre las que están en
 * un turno PRIORITY en curso de esa ciudad (y zona de la tienda). El
 * repartidor no elige. Sin moto libre, el envío queda en cola y el cron de
 * cada minuto lo asigna a la primera que se libere.
 */
@Injectable()
export class PriorityDispatchService {
  private readonly logger = new Logger(PriorityDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly delivery: DeliveryService,
    private readonly notifications: NotificationsService,
  ) {}

  async dispatch(shipmentId: string, now = new Date()): Promise<DispatchResult> {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        id: true,
        status: true,
        deliveryType: true,
        pickupDeliveryId: true,
        originZone: true,
        orders: { take: 1, select: { product: { select: { seller: { select: { storeName: true, pickupLat: true, pickupLng: true, pickupZoneId: true, pickupZone: { select: { name: true } } } } } } } },
      },
    });
    if (!shipment || shipment.deliveryType !== DeliveryType.PRIORITY || shipment.status !== DeliveryStatus.READY_FOR_PICKUP || shipment.pickupDeliveryId) {
      return { assigned: false, reason: 'NOT_PENDING' };
    }
    // Un despacho por ciudad a la vez: dos envíos no eligen la misma moto
    const lockKey = `priority:dispatch:${shipment.originZone}`;
    const token = await this.redis.lock(lockKey, 20_000);
    if (!token) return { assigned: false, reason: 'BUSY' };
    try {
      const seller = shipment.orders[0]?.product.seller;
      // Motos activas en un turno PRIORITY en curso que cubre la zona de la tienda,
      // sin un prioritario reciente (shift-queries: la misma regla que la cotización)
      const motos = await priorityAvailability(this.prisma, shipment.originZone, seller?.pickupZoneId || undefined, now);
      if (!motos.shifts) return { assigned: false, reason: 'NO_SHIFT', detail: describeAvailability(motos) };
      if (!motos.free.length) return { assigned: false, reason: 'NO_FREE_RIDER', detail: describeAvailability(motos) };

      const ordered = await this.byDistance(motos.free, seller ? toLatLng(seller.pickupLat, seller.pickupLng) : null, now);
      for (const c of ordered) {
        if (!(await this.delivery.assignPriority(shipmentId, c.id))) return { assigned: false, reason: 'NOT_PENDING' };
        const where = seller ? `${seller.storeName}${seller.pickupZone?.name ? ` (${seller.pickupZone.name})` : ''}` : 'la tienda';
        await this.notify(c.userId, 'Nuevo envío prioritario', `Recoge el pedido en ${where} y llévalo directo al comprador.`, `/delivery/shipments/${shipmentId}`);
        this.logger.log(`Prioritario ${shipmentId} → moto ${c.id}${c.distanceM != null ? ` a ${Math.round(c.distanceM)} m` : ''}`);
        return { assigned: true, riderId: c.id, distanceM: c.distanceM };
      }
      return { assigned: false, reason: 'NO_FREE_RIDER' };
    } finally {
      await this.redis.unlock(lockKey, token);
    }
  }

  /**
   * Orden de preferencia: primero las motos con posición reciente, de la más
   * cercana a la tienda a la más lejana; después las que no mandaron posición,
   * la que lleva más tiempo sin un prioritario primero.
   */
  private async byDistance(riders: { id: string; userId: string }[], store: { lat: number; lng: number } | null, now: Date) {
    const positions = await this.redis.mgetJson<LivePos>(riders.map((r) => `rider:pos:${r.id}`));
    const withPos: { id: string; userId: string; distanceM: number | null }[] = [];
    const withoutPos: { id: string; userId: string; distanceM: number | null }[] = [];
    riders.forEach((r, i) => {
      const p = positions[i];
      const fresh = p && typeof p.lat === 'number' && typeof p.lng === 'number' && now.getTime() - (p.ts ?? 0) <= POSITION_MAX_AGE_MS;
      if (fresh && store) withPos.push({ ...r, distanceM: haversineM(store, { lat: p!.lat, lng: p!.lng }) });
      else withoutPos.push({ ...r, distanceM: null });
    });
    withPos.sort((a, b) => a.distanceM! - b.distanceM!);
    if (withoutPos.length > 1) {
      const last = await this.prisma.shipment.groupBy({
        by: ['pickupDeliveryId'],
        where: { deliveryType: DeliveryType.PRIORITY, pickupDeliveryId: { in: withoutPos.map((r) => r.id) } },
        _max: { assignedAt: true },
      });
      const at = (id: string) => last.find((l) => l.pickupDeliveryId === id)?._max.assignedAt?.getTime() ?? 0;
      withoutPos.sort((a, b) => at(a.id) - at(b.id));
    }
    return [...withPos, ...withoutPos];
  }

  /** Cada minuto: los prioritarios que esperan moto (no había libre, o se liberó una). */
  @DeliveryCron(CronExpression.EVERY_MINUTE)
  async dispatchQueued(now = new Date()) {
    const queued: Prisma.ShipmentWhereInput = {
      deliveryType: DeliveryType.PRIORITY,
      status: DeliveryStatus.READY_FOR_PICKUP,
      pickupDeliveryId: null,
      paymentIntent: { paidAt: { not: null } },
    };
    const select = { id: true, updatedAt: true, orders: { select: { readyAt: true, product: { select: { seller: { select: { storeName: true } } } } } } } satisfies Prisma.ShipmentSelect;
    const pending = await this.prisma.shipment.findMany({
      where: { AND: [queued, freshQueueWhere(now)] },
      orderBy: { updatedAt: 'asc' },
      select,
      take: 50,
    });
    let assigned = 0;
    for (const s of pending) {
      try {
        const r = await this.dispatch(s.id, now);
        if (r.assigned) {
          assigned++;
          continue;
        }
        if (r.reason === 'NOT_PENDING' || r.reason === 'BUSY') continue;
        await this.reportQueued(s, r, now);
      } catch (err) {
        this.logger.error(`No se pudo despachar el prioritario ${s.id}: ${(err as Error)?.message ?? err}`);
      }
    }
    // Vencidos (B6 del 19-11): no se asignan solos, se avisa al admin una vez por día
    const expiredWhere: Prisma.ShipmentWhereInput = { AND: [queued, { NOT: freshQueueWhere(now) }] };
    const expired = await this.prisma.shipment.findMany({ where: expiredWhere, orderBy: { updatedAt: 'asc' }, select, take: 50 });
    const expiredTotal = expired.length < 50 ? expired.length : await this.prisma.shipment.count({ where: expiredWhere });
    await this.reportExpired(expired, expiredTotal, now);
    return { pending: pending.length, assigned, expired: expired.length };
  }

  /** Último día en que se mandó cada resumen (por si Redis no está). */
  private readonly digestSent = new Map<string, string>();

  /** ¿Toca el resumen del día `kind`? Uno por día (Redis + memoria). */
  private async digestDue(kind: string, now: Date): Promise<boolean> {
    const day = isoDay(boliviaClock(now).date);
    if (this.digestSent.get(kind) === day) return false;
    this.digestSent.set(kind, day);
    return this.redis.acquire(`priority:${kind}:digest:${day}`, 26 * 60 * 60_000);
  }

  /** «#0EEFF050 (Fit Sajama, 30 h), #F52FB5F5 (…) y 6 más» */
  private static listCodes(items: { code: string; detail: string }[], total: number, max = 8) {
    const shown = items.slice(0, max).map((i) => `${i.code} (${i.detail})`).join(', ');
    return total > max ? `${shown} y ${total - max} más` : shown;
  }

  /**
   * Prioritarios que esperaron moto más de PRIORITY_QUEUE_MAX_HOURS: ya no se
   * asignan solos, los decide el admin. N1 del 19-11: antes llegaba un aviso
   * por envío (decenas seguidos); ahora UN resumen por día con todos.
   */
  private async reportExpired(
    expired: { id: string; updatedAt: Date; orders: { readyAt: Date | null; product: { seller: { storeName: string } } }[] }[],
    total: number,
    now: Date,
  ) {
    if (!expired.length) return;
    const items = expired.map((s) => {
      const readyAt = Math.max(0, ...s.orders.map((o) => o.readyAt?.getTime() ?? 0)) || s.updatedAt.getTime();
      const hours = Math.max(0, Math.round((now.getTime() - readyAt) / 3_600_000));
      return { code: ticketCode(s.id), detail: `${s.orders[0]?.product.seller.storeName ?? 'tienda'}, ${hours} h` };
    });
    const list = PriorityDispatchService.listCodes(items, total);
    if (await this.redis.acquire('priority:expired:log', 60 * 60_000)) {
      this.logger.warn(`${total} prioritario(s) vencido(s) en cola (más de ${PRIORITY_QUEUE_MAX_HOURS} h, ya no se asignan solos): ${PriorityDispatchService.listCodes(items, total, 10)}`);
    }
    if (!(await this.digestDue('expired', now))) return;
    await this.notifyAdmins(
      'Prioritarios vencidos en cola',
      `${total === 1 ? '1 prioritario espera' : `${total} prioritarios esperan`} moto hace más de ${PRIORITY_QUEUE_MAX_HOURS} h y ya no se asigna${total === 1 ? '' : 'n'} solo${total === 1 ? '' : 's'}: ${list}. Asígnalos a mano a una moto o habla con los compradores.`,
      '/admin/delivery/shipments?deliveryType=PRIORITY&status=READY_FOR_PICKUP',
    );
  }

  /**
   * Prioritario en cola: lo deja en el log (una vez cada 10 min por envío) y,
   * si ya esperó QUEUE_ALERT_MIN minutos, avisa una sola vez al admin para que
   * lo asigne a mano (BT1 del 05-11: esperó 10 min sin moto y sin rastro en el log).
   */
  private async reportQueued(
    s: { id: string; updatedAt: Date; orders: { readyAt: Date | null; product: { seller: { storeName: string } } }[] },
    r: Extract<DispatchResult, { assigned: false }>,
    now: Date,
  ) {
    const readyAt = Math.max(0, ...s.orders.map((o) => o.readyAt?.getTime() ?? 0)) || s.updatedAt.getTime();
    const waitMin = Math.max(0, Math.round((now.getTime() - readyAt) / 60_000));
    const code = ticketCode(s.id);
    if (await this.redis.acquire(`priority:queued:log:${s.id}`, 10 * 60_000)) {
      this.logger.warn(`Prioritario ${code} en cola hace ${waitMin} min (${r.reason}): ${r.detail ?? 'sin detalle'}`);
    }
    if (waitMin < QUEUE_ALERT_MIN) return;
    if (!(await this.redis.acquire(`priority:queued:alert:${s.id}`, 24 * 60 * 60_000))) return;
    const store = s.orders[0]?.product.seller.storeName ?? 'la tienda';
    await this.notifyAdmins(
      'Prioritario sin moto',
      `El envío ${code} de ${store} espera moto hace ${waitMin} min (${r.detail ?? r.reason}). Asígnalo a mano o agrega motos al turno.`,
      '/admin/delivery/shipments',
    );
  }

  /**
   * Cada 10 min: prioritarios «en curso» sin movimiento desde hace más de
   * PRIORITY_BUSY_MAX_HOURS. Ya no ocupan a la moto (shift-queries), así que
   * hay que avisar al admin para que los cierre o los reasigne. Un aviso por envío.
   */
  @DeliveryCron(CronExpression.EVERY_10_MINUTES)
  async reportStale(now = new Date()) {
    const since = new Date(now.getTime() - PRIORITY_BUSY_MAX_HOURS * 60 * 60 * 1000);
    const stale = await this.prisma.shipment.findMany({
      where: {
        deliveryType: DeliveryType.PRIORITY,
        status: { in: BUSY_PRIORITY_STATUSES },
        pickupDeliveryId: { not: null },
        NOT: { OR: [{ assignedAt: { gte: since } }, { pickedUpAt: { gte: since } }, { dispatchedAt: { gte: since } }, { arrivedAt: { gte: since } }] },
      },
      select: { id: true, status: true, assignedAt: true, pickedUpAt: true, dispatchedAt: true, arrivedAt: true, pickupDelivery: { select: { user: { select: { displayName: true, email: true } } } } },
      take: 50,
    });
    const label: Partial<Record<DeliveryStatus, string>> = { ASSIGNED: 'Asignado', PICKED_UP: 'Recogido', IN_TRANSIT: 'En camino' };
    if (!stale.length) return { stale: 0 };
    const items = stale.map((s) => {
      const last = Math.max(...[s.assignedAt, s.pickedUpAt, s.dispatchedAt, s.arrivedAt].map((d) => d?.getTime() ?? 0));
      const hours = last ? Math.round((now.getTime() - last) / 3_600_000) : null;
      const rider = resolveDisplayName(s.pickupDelivery?.user);
      return { code: ticketCode(s.id), detail: `«${label[s.status] ?? s.status}»${hours != null ? ` hace ${hours} h` : ''}, ${rider}` };
    });
    if (await this.redis.acquire('priority:stale:log', 60 * 60_000)) {
      this.logger.warn(`${stale.length} prioritario(s) sin movimiento (ya no ocupan a la moto): ${PriorityDispatchService.listCodes(items, stale.length, 10)}`);
    }
    // N1 del 19-11: un resumen por día (B3: se repite cada día mientras sigan sin cerrarse)
    if (await this.digestDue('stale', now)) {
      await this.notifyAdmins(
        'Prioritarios sin movimiento',
        `${stale.length === 1 ? '1 prioritario sigue' : `${stale.length} prioritarios siguen`} en curso sin movimiento: ${PriorityDispatchService.listCodes(items, stale.length)}. Ciérralos o reasígnalos; las motos ya reciben otros prioritarios.`,
        '/admin/delivery/shipments?deliveryType=PRIORITY',
      );
    }
    return { stale: stale.length };
  }

  private async notifyAdmins(title: string, message: string, link: string) {
    const admins = await this.prisma.user.findMany({ where: { roles: { has: Role.ADMIN }, deletedAt: null }, select: { id: true }, take: 20 });
    for (const a of admins) await this.notify(a.id, title, message, link);
  }

  private async notify(userId: string, title: string, message: string, link: string) {
    try {
      await this.notifications.createNotification(userId, title, message, 'DELIVERY', link);
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}: ${title}`, err as any);
    }
  }
}
