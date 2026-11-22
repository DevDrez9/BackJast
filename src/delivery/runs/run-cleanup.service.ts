import { isDeliveryEnabled } from '../../config/delivery-enabled.guard';
import { DeliveryCron } from '../../config/delivery-cron';
import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { DeliveryStatus, DeliveryType, PaymentStatus, Prisma, Role, RunStatus, RunType, ShiftType, StopStatus, StopType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { ticketCode } from '../../common/utils/display-code.util';
import { boliviaClock, boliviaDayLabel, isoDay } from '../warehouses/route-window.util';
import { ShiftScheduleRow, estimateFromShifts, nextShiftSlot } from '../shifts/shift-schedule';
import { OPEN_RUN_STATUSES, RunsService } from './runs.service';

const OPEN_STOP: StopStatus[] = [StopStatus.PENDING, StopStatus.ARRIVED];
const NOT_STARTED: RunStatus[] = [RunStatus.PLANNED, RunStatus.ASSIGNED];

/** Horas «Listo para recoger» (o en el depósito sin salir) tras las que se avisa al admin. */
export const SHIPMENT_STUCK_ALERT_HOURS = Number(process.env.SHIPMENT_STUCK_ALERT_HOURS) || 24;

/** Estados del envío estándar antes de salir a reparto (la fecha estimada todavía puede moverse). */
const BEFORE_DISPATCH: DeliveryStatus[] = [DeliveryStatus.AWAITING_STORE, DeliveryStatus.READY_FOR_PICKUP, DeliveryStatus.AT_WAREHOUSE, DeliveryStatus.AT_DEST_CITY];

/**
 * ¿La ruta está vencida? Recojo / entrega que no salió (PLANNED / ASSIGNED) y
 * es de un día anterior (hora de Bolivia).
 */
export function isStaleRun(run: { type: RunType; status: RunStatus; serviceDate: Date }, now = new Date()): boolean {
  if (run.type === RunType.PRIORITY || !NOT_STARTED.includes(run.status)) return false;
  return run.serviceDate.getTime() < boliviaClock(now).date.getTime();
}

/** ¿La ruta ya no tiene nada que hacer? (sin paradas de tienda / comprador abiertas) */
export function isEmptyRun(run: { type: RunType; stops: { type: StopType; status: StopStatus }[] }): boolean {
  if (run.type === RunType.PRIORITY) return false;
  return !run.stops.some((s) => s.type !== StopType.WAREHOUSE && OPEN_STOP.includes(s.status));
}

/**
 * Mantenimiento de rutas y fechas (B2 y B3 del 19-11).
 *
 * B2: Jorge tenía 9 rutas de entrega del 5 nov «Asignadas» con 0 paradas y las
 * rutas de hoy quedaban «En cola: inicia primero la anterior».
 * B3: un envío «Listo para recoger» desde el 5 nov seguía en una ruta de recojo
 * que nunca se hizo y decía «sale a reparto el 5 nov».
 *
 * Cada 10 min (y al arrancar):
 * 1. Rutas sin paradas abiertas → se cierran (canceladas si no salieron; terminadas si estaban en curso).
 * 2. Rutas de días anteriores que no salieron → se cancelan y sus pedidos y
 *    envíos vuelven a la próxima generación (el próximo turno los toma).
 * 3. Pedidos colgados de una parada cerrada → vuelven a quedar libres.
 * 4. Fechas estimadas que ya pasaron (`estimatedDispatchDate` ≤ hoy y el
 *    envío no está en una ruta) → se recalculan con los turnos y se avisa al
 *    comprador si su pedido ya estaba listo.
 * 5. Envíos atascados más de SHIPMENT_STUCK_ALERT_HOURS → un aviso por día al admin.
 */
@Injectable()
export class RunCleanupService implements OnModuleInit {
  private readonly logger = new Logger(RunCleanupService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunsService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  onModuleInit() {
    if (!isDeliveryEnabled()) return;
    if (process.env.NODE_ENV === 'test') return;
    const t = setTimeout(() => this.sweep().catch((err) => this.logger.error(`Mantenimiento de rutas al arrancar: ${(err as Error)?.message ?? err}`)), 30_000);
    (t as { unref?: () => void }).unref?.();
  }

  @DeliveryCron(CronExpression.EVERY_10_MINUTES)
  async sweep(now = new Date()) {
    if (this.running) return null;
    this.running = true;
    try {
      const closed = await this.closeEmptyRuns(now);
      const stale = await this.cancelStaleRuns(now);
      const unfinished = await this.releaseUnfinishedRuns(now);
      const orphans = await this.releaseOrphanOrders();
      const rescheduled = (await this.rescheduleOverdue(now)) + (await this.rescheduleInTodaysRun(now));
      const stuck = await this.alertStuck(now);
      if (closed.cancelled + closed.completed + stale.cancelled + unfinished.released + orphans + rescheduled + stuck > 0) {
        this.logger.log(
          `Mantenimiento de rutas: ${closed.cancelled} vacía(s) cancelada(s), ${closed.completed} terminada(s), ${stale.cancelled} vencida(s) cancelada(s), ` +
            `${unfinished.released} parada(s) de rutas en curso de días anteriores liberada(s), ` +
            `${orphans} pedido(s) liberado(s), ${rescheduled} fecha(s) recalculada(s), ${stuck} envío(s) atascado(s) avisado(s)`,
        );
      }
      return { ...closed, staleCancelled: stale.cancelled, unfinishedReleased: unfinished.released, orphans, rescheduled, stuck };
    } finally {
      this.running = false;
    }
  }

  // ------------------------------------------------------------------ 1. vacías

  async closeEmptyRuns(now = new Date()) {
    const runs = await this.prisma.deliveryRun.findMany({
      where: {
        type: { in: [RunType.PICKUP, RunType.DELIVERY] },
        status: { in: OPEN_RUN_STATUSES },
        stops: { none: { type: { not: StopType.WAREHOUSE }, status: { in: OPEN_STOP } } },
      },
      select: { id: true, status: true },
      take: 500,
    });
    let cancelled = 0;
    let completed = 0;
    for (const r of runs) {
      if (r.status === RunStatus.IN_PROGRESS) {
        // Terminó todo pero no se cerró (p. ej. el último paquete se entregó con el servidor caído)
        if (await this.runs.maybeComplete(r.id)) completed++;
        continue;
      }
      const res = await this.prisma.$transaction([
        this.prisma.runStop.updateMany({ where: { runId: r.id, status: { in: OPEN_STOP } }, data: { status: StopStatus.SKIPPED, failReason: 'Ruta sin paradas' } }),
        this.prisma.deliveryRun.updateMany({ where: { id: r.id, status: { in: NOT_STARTED } }, data: { status: RunStatus.CANCELLED, cancelledAt: now } }),
      ]);
      if (res[1].count) cancelled++;
    }
    return { cancelled, completed };
  }

  // ---------------------------------------------------------------- 2. vencidas

  async cancelStaleRuns(now = new Date()) {
    const today = boliviaClock(now).date;
    const runs = await this.prisma.deliveryRun.findMany({
      where: { type: { in: [RunType.PICKUP, RunType.DELIVERY] }, status: { in: NOT_STARTED }, serviceDate: { lt: today } },
      select: {
        id: true,
        type: true,
        serviceDate: true,
        riderId: true,
        rider: { select: { userId: true } },
        stops: { where: { status: { in: OPEN_STOP } }, select: { id: true, type: true, shipment: { select: { id: true, status: true } }, orders: { select: { shipmentId: true } } } },
      },
      take: 200,
    });
    let cancelled = 0;
    const byRider = new Map<string, number>();
    const blocked: string[] = [];
    const released = new Set<string>();
    for (const r of runs) {
      // Paquetes ya cargados (IN_TRANSIT) no se sueltan solos: lo decide el admin
      if (r.stops.some((s) => s.shipment?.status === DeliveryStatus.IN_TRANSIT)) {
        blocked.push(r.id);
        continue;
      }
      const label = isoDay(r.serviceDate);
      const res = await this.prisma.$transaction([
        this.prisma.orderTicket.updateMany({ where: { pickupStop: { runId: r.id }, deliveryStatus: DeliveryStatus.READY_FOR_PICKUP }, data: { pickupStopId: null } }),
        this.prisma.runStop.updateMany({ where: { runId: r.id, status: { in: OPEN_STOP } }, data: { status: StopStatus.SKIPPED, failReason: `Ruta vencida: no se hizo el ${label}` } }),
        this.prisma.deliveryRun.updateMany({ where: { id: r.id, status: { in: NOT_STARTED } }, data: { status: RunStatus.CANCELLED, cancelledAt: now } }),
      ]);
      if (!res[2].count) continue;
      cancelled++;
      for (const s of r.stops) {
        if (s.shipment) released.add(s.shipment.id);
        for (const o of s.orders) if (o.shipmentId) released.add(o.shipmentId);
      }
      if (r.rider?.userId) byRider.set(r.rider.userId, (byRider.get(r.rider.userId) ?? 0) + 1);
    }
    for (const [userId, n] of byRider) {
      await this.notify(userId, 'Rutas vencidas cerradas', `Se cerraron ${n} ruta(s) de días anteriores que no se hicieron. Sus pedidos vuelven al próximo turno.`, '/delivery/runs');
    }
    if (cancelled) {
      this.logger.warn(`Se cancelaron ${cancelled} ruta(s) vencida(s) de días anteriores; ${released.size} envío(s) vuelven a la próxima generación`);
      await this.notifyAdmins(
        'Rutas vencidas cerradas',
        `Se cancelaron ${cancelled} ruta(s) de días anteriores que no se hicieron. Sus ${released.size} envío(s) entran en el próximo turno de su zona y se recalculó su fecha.`,
        '/admin/delivery/runs?status=CANCELLED',
      );
    }
    if (blocked.length) {
      await this.notifyAdminsOnce(
        `runs:stale-blocked:${isoDay(today)}`,
        'Rutas vencidas con paquetes cargados',
        `${blocked.length} ruta(s) de días anteriores no salieron pero tienen paquetes cargados. Revísalas (descarga los paquetes o reasigna la ruta).`,
        '/admin/delivery/runs?status=ASSIGNED',
      );
    }
    return { cancelled, released: [...released] };
  }

  // ------------------------------------------ 2b. en curso de días anteriores

  /**
   * Rutas que se iniciaron un día anterior y nunca se terminaron (log del 19-11:
   * envíos «listos para recoger» con fecha del 17 y 18 nov que no se
   * reprogramaban porque seguían en una ruta de recojo «En curso» de esos días).
   * - Recojo: las tiendas que no se visitaron se sueltan (sus pedidos vuelven
   *   al próximo turno) y la ruta se cierra si ya no quedan paquetes en manos del repartidor.
   * - Entrega: los paquetes los tiene el repartidor; no se tocan, se avisa al admin (un resumen por día).
   */
  async releaseUnfinishedRuns(now = new Date()) {
    const today = boliviaClock(now).date;
    const runs = await this.prisma.deliveryRun.findMany({
      where: { type: { in: [RunType.PICKUP, RunType.DELIVERY] }, status: RunStatus.IN_PROGRESS, serviceDate: { lt: today } },
      select: { id: true, type: true, serviceDate: true, stops: { where: { status: { in: OPEN_STOP }, type: { not: StopType.WAREHOUSE } }, select: { id: true, type: true } } },
      take: 200,
    });
    let released = 0;
    let deliveries = 0;
    for (const r of runs) {
      if (r.type === RunType.DELIVERY) {
        if (r.stops.length) deliveries++;
        else await this.runs.maybeComplete(r.id);
        continue;
      }
      const stopIds = r.stops.filter((st) => st.type === StopType.STORE_PICKUP).map((st) => st.id);
      if (stopIds.length) {
        const res = await this.prisma.$transaction([
          this.prisma.orderTicket.updateMany({ where: { pickupStopId: { in: stopIds }, deliveryStatus: DeliveryStatus.READY_FOR_PICKUP }, data: { pickupStopId: null } }),
          this.prisma.runStop.updateMany({ where: { id: { in: stopIds }, status: { in: OPEN_STOP } }, data: { status: StopStatus.SKIPPED, failReason: `No se recogió: la ruta del ${isoDay(r.serviceDate)} no se terminó` } }),
        ]);
        released += res[1].count;
      }
      await this.runs.maybeComplete(r.id);
    }
    if (deliveries) {
      await this.notifyAdminsOnce(
        `runs:unfinished-delivery:${isoDay(today)}`,
        'Rutas de entrega sin terminar',
        `${deliveries} ruta(s) de entrega de días anteriores siguen «En curso» con paquetes en manos del repartidor. Revisa con ellos si se entregaron o márcalos como entrega fallida.`,
        '/admin/delivery/runs?status=IN_PROGRESS',
      );
    }
    return { released, deliveries };
  }

  // --------------------------------------------------------------- 3. huérfanos

  /** Pedidos listos para recoger apuntando a una parada cerrada o a una ruta terminada: nunca se volverían a rutear. */
  async releaseOrphanOrders() {
    const res = await this.prisma.orderTicket.updateMany({
      where: {
        deliveryStatus: DeliveryStatus.READY_FOR_PICKUP,
        pickupStopId: { not: null },
        OR: [{ pickupStop: { status: { notIn: OPEN_STOP } } }, { pickupStop: { run: { status: { notIn: OPEN_RUN_STATUSES } } } }],
      },
      data: { pickupStopId: null },
    });
    return res.count;
  }

  // ----------------------------------------------------- 4. fechas que pasaron

  /**
   * Envíos estándar que todavía no salen y cuya fecha estimada ya llegó o pasó
   * sin estar en una ruta: se recalcula con los turnos desde ahora (B3/B4 del
   * 19-11: el pedido decía «sale a reparto hoy» cuando la tienda todavía no lo
   * marcó listo, o «el 5 nov» 14 días después). Solo se mueve hacia adelante.
   */
  async rescheduleOverdue(now = new Date()) {
    const today = boliviaClock(now).date;
    const shipments = await this.prisma.shipment.findMany({
      where: {
        deliveryType: DeliveryType.STANDARD,
        status: { in: BEFORE_DISPATCH },
        estimatedDispatchDate: { lte: today },
        // Ya va en una ruta abierta (recojo o entrega): la fecha sigue valiendo
        runStops: { none: { status: { in: OPEN_STOP }, run: { status: { in: OPEN_RUN_STATUSES } } } },
        orders: { none: { pickupStopId: { not: null }, deliveryStatus: DeliveryStatus.READY_FOR_PICKUP } },
        paymentIntent: { paidAt: { not: null } },
      },
      select: {
        id: true,
        status: true,
        isIntercity: true,
        estimatedDays: true,
        estimatedDispatchDate: true,
        originZone: true,
        destZone: true,
        dropoffZoneId: true,
        receptionFrom: true,
        receptionTo: true,
        buyer: { select: { userId: true } },
        orders: { where: { paymentStatus: PaymentStatus.HELD_IN_ESCROW }, take: 1, select: { product: { select: { seller: { select: { pickupZoneId: true } } } } } },
      },
      take: 300,
    });
    if (!shipments.length) return 0;

    const areas = [...new Set(shipments.flatMap((s) => [s.originZone, s.destZone]))];
    const rows = await this.prisma.deliveryShift.findMany({
      where: { isActive: true, deletedAt: null, type: { in: [ShiftType.PICKUP, ShiftType.DELIVERY] }, area: { in: areas } },
      select: { id: true, type: true, zoneId: true, weekdays: true, startTime: true, endTime: true, lastGeneratedOn: true, area: true },
    });
    const of = (type: ShiftType, area: string): ShiftScheduleRow[] => rows.filter((r) => r.type === type && r.area === area);

    let changed = 0;
    for (const s of shipments) {
      if (!s.orders.length) continue; // sin órdenes pagadas (reembolsado)
      const reception = s.receptionFrom && s.receptionTo ? { from: s.receptionFrom, to: s.receptionTo } : null;
      let next: { dispatchDate: Date; window: { from: string; to: string } | null } | null = null;
      if (s.status === DeliveryStatus.AT_WAREHOUSE || s.status === DeliveryStatus.AT_DEST_CITY) {
        // Interciudad: la fecha es la salida del depósito de origen y ya salió (o espera el transporte)
        if (s.isIntercity) continue;
        // Local en el depósito: solo falta el turno de entrega
        const slot = nextShiftSlot(of(ShiftType.DELIVERY, s.destZone), s.dropoffZoneId, now, reception);
        if (slot) next = { dispatchDate: slot.date, window: { from: slot.startTime, to: slot.endTime } };
      } else {
        const est = estimateFromShifts(
          of(ShiftType.PICKUP, s.originZone),
          of(ShiftType.DELIVERY, s.destZone),
          { pickupZoneId: s.orders[0].product.seller.pickupZoneId, dropoffZoneId: s.dropoffZoneId, reception, isIntercity: s.isIntercity, estimatedDays: s.estimatedDays },
          now,
        );
        if (est) next = { dispatchDate: est.dispatchDate, window: est.deliveryWindow };
      }
      if (!next || !s.estimatedDispatchDate || next.dispatchDate.getTime() <= s.estimatedDispatchDate.getTime()) continue;
      const res = await this.prisma.shipment.updateMany({
        where: { id: s.id, estimatedDispatchDate: s.estimatedDispatchDate },
        data: { estimatedDispatchDate: next.dispatchDate },
      });
      if (!res.count) continue;
      changed++;
      // El comprador se entera solo si su pedido ya estaba listo (la demora es de la logística, no de la tienda)
      if (s.status !== DeliveryStatus.AWAITING_STORE && s.buyer?.userId) {
        const when = boliviaDayLabel(next.dispatchDate, now);
        const slot = next.window ? ` entre ${next.window.from} y ${next.window.to}` : '';
        await this.notify(
          s.buyer.userId,
          'Tu pedido cambió de fecha',
          `Tu pedido ${ticketCode(s.id)} no salió en la fecha prevista. Ahora sale a reparto ${when}${s.isIntercity ? '' : slot}.`,
          '/orders',
        );
      }
    }
    return changed;
  }

  // ------------------------------------------------------------- 5. atascados

  /** Envíos que ya van en una ruta abierta de hoy: no están atascados, se están moviendo. */
  private static notInTodaysRun(today: Date): Prisma.ShipmentWhereInput {
    const openToday = { status: { in: OPEN_STOP }, run: { status: { in: OPEN_RUN_STATUSES }, serviceDate: { gte: today } } };
    return { runStops: { none: openToday }, orders: { none: { pickupStop: openToday } } };
  }

  /** Último día en que salió el resumen de atrasados (por si Redis no está). */
  private stuckDigestDay = '';

  /**
   * Envíos atrasados: un RESUMEN por día al admin (log del 19-11: después del
   * primero, cada 10 min llegaba otro aviso con los 1 o 2 envíos que cruzaban
   * las 24 h). No cuenta los que ya van en una ruta abierta de hoy.
   */
  async alertStuck(now = new Date()) {
    const since = new Date(now.getTime() - SHIPMENT_STUCK_ALERT_HOURS * 60 * 60 * 1000);
    const today = boliviaClock(now).date;
    const where: Prisma.ShipmentWhereInput = {
      deliveryType: DeliveryType.STANDARD,
      paymentIntent: { paidAt: { not: null } },
      OR: [
        { status: DeliveryStatus.READY_FOR_PICKUP, orders: { some: { readyAt: { lt: since }, paymentStatus: PaymentStatus.HELD_IN_ESCROW } } },
        // En el depósito: solo si ya pasó el día en que tenía que salir (log del 19-11: «en el depósito hace 1 día, sale hoy» no es un atraso)
        { status: DeliveryStatus.AT_WAREHOUSE, isIntercity: false, pickedUpAt: { lt: since }, OR: [{ estimatedDispatchDate: null }, { estimatedDispatchDate: { lt: today } }] },
      ],
      AND: [RunCleanupService.notInTodaysRun(today)],
    };
    const day = isoDay(today);
    if (this.stuckDigestDay === day) return 0;
    const stuck = await this.prisma.shipment.findMany({
      where,
      orderBy: { updatedAt: 'asc' },
      select: { id: true, status: true, pickedUpAt: true, estimatedDispatchDate: true, orders: { select: { readyAt: true } } },
      take: 100,
    });
    if (!stuck.length) return 0;
    this.stuckDigestDay = day;
    if (this.redis && !(await this.redis.acquire(`shipments:stuck:digest:${day}`, 26 * 60 * 60_000))) return 0;
    const total = stuck.length < 100 ? stuck.length : await this.prisma.shipment.count({ where });
    const describe = (s: (typeof stuck)[number]) => {
      const since = s.status === DeliveryStatus.READY_FOR_PICKUP ? Math.min(...s.orders.map((o) => o.readyAt?.getTime() ?? now.getTime())) : s.pickedUpAt?.getTime() ?? now.getTime();
      const days = Math.max(1, Math.round((now.getTime() - since) / (24 * 60 * 60 * 1000)));
      const state = s.status === DeliveryStatus.READY_FOR_PICKUP ? 'listo para recoger' : 'en el depósito';
      const next = s.estimatedDispatchDate ? `, sale ${boliviaDayLabel(s.estimatedDispatchDate, now)}` : '';
      return `${ticketCode(s.id)} (${state} hace ${days} día(s)${next})`;
    };
    const list = (n: number) => `${stuck.slice(0, n).map(describe).join(', ')}${total > n ? ` y ${total - n} más` : ''}`;
    this.logger.warn(`Envíos atrasados (más de ${SHIPMENT_STUCK_ALERT_HOURS} h, resumen del día): ${list(10)}`);
    await this.notifyAdmins(
      'Envíos atrasados',
      `${total} envío(s) llevan más de ${SHIPMENT_STUCK_ALERT_HOURS} h sin avanzar: ${list(5)}. Ya se reprogramaron al próximo turno; revisa si hay repartidores en los turnos de su zona.`,
      '/admin/delivery/shipments?status=READY_FOR_PICKUP',
    );
    return total;
  }

  /**
   * Envíos con fecha pasada que YA van en una ruta abierta de hoy (log del
   * 19-11: 38 decían «sale el mié 18 nov» porque rescheduleOverdue salta los
   * que están en ruta). Entrega de hoy → sale hoy (el día de la ruta). Recojo de
   * hoy → el próximo turno de entrega desde ahora.
   */
  async rescheduleInTodaysRun(now = new Date()) {
    const today = boliviaClock(now).date;
    const openToday = { status: { in: OPEN_STOP }, run: { status: { in: OPEN_RUN_STATUSES }, serviceDate: { gte: today } } };
    const rows = await this.prisma.shipment.findMany({
      where: {
        deliveryType: DeliveryType.STANDARD,
        status: { in: BEFORE_DISPATCH },
        isIntercity: false,
        estimatedDispatchDate: { lt: today },
        OR: [{ runStops: { some: openToday } }, { orders: { some: { pickupStop: openToday } } }],
      },
      select: {
        id: true,
        estimatedDispatchDate: true,
        destZone: true,
        dropoffZoneId: true,
        receptionFrom: true,
        receptionTo: true,
        runStops: { where: openToday, select: { run: { select: { serviceDate: true } } }, take: 1 },
      },
      take: 300,
    });
    if (!rows.length) return 0;
    const areas = [...new Set(rows.map((r) => r.destZone))];
    const shifts = await this.prisma.deliveryShift.findMany({
      where: { isActive: true, deletedAt: null, type: ShiftType.DELIVERY, area: { in: areas } },
      select: { id: true, type: true, zoneId: true, weekdays: true, startTime: true, endTime: true, lastGeneratedOn: true, area: true },
    });
    let changed = 0;
    for (const r of rows) {
      let date: Date | null = r.runStops[0]?.run.serviceDate ?? null;
      if (!date) {
        const reception = r.receptionFrom && r.receptionTo ? { from: r.receptionFrom, to: r.receptionTo } : null;
        date = nextShiftSlot(shifts.filter((x) => x.area === r.destZone), r.dropoffZoneId, now, reception)?.date ?? today;
      }
      if (date.getTime() < today.getTime()) date = today;
      const res = await this.prisma.shipment.updateMany({ where: { id: r.id, estimatedDispatchDate: r.estimatedDispatchDate }, data: { estimatedDispatchDate: date } });
      changed += res.count;
    }
    return changed;
  }

  // ------------------------------------------------------------------- avisos

  private async notify(userId: string, title: string, message: string, link: string) {
    try {
      await this.notifications.createNotification(userId, title, message, 'DELIVERY', link);
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}: ${title}`, err as any);
    }
  }

  private async notifyAdmins(title: string, message: string, link: string) {
    const admins = await this.prisma.user.findMany({ where: { roles: { has: Role.ADMIN }, deletedAt: null }, select: { id: true }, take: 20 });
    for (const a of admins) await this.notify(a.id, title, message, link);
  }

  private async notifyAdminsOnce(key: string, title: string, message: string, link: string) {
    if (this.redis && !(await this.redis.acquire(`alert:${key}`, 26 * 60 * 60_000))) return;
    await this.notifyAdmins(title, message, link);
  }
}
