import { isDeliveryEnabled } from '../../config/delivery-enabled.guard';
import { DeliveryCron } from '../../config/delivery-cron';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { PaymentStatus, Prisma, RiderType, Role, RunStatus, RunType, ShiftType, StopType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { resolveDisplayName } from '../../users/display-name.util';
import { ZONE_VIEW_SELECT } from '../delivery-zones/zone.util';
import { RoutePlannerService, RoutesGenerationBusyException, GenerationResult } from '../runs/route-planner.service';
import { ACTIVE_RUN_STATUSES } from '../runs/runs.service';
import { boliviaClock, boliviaDayLabel, formatHHmm, isoDay, parseHHmm } from '../warehouses/route-window.util';
import { canonicalCity, zoneKey } from '../zones';
import { CreateShiftDto, ListShiftsQueryDto, UpdateShiftDto } from './shifts.dto';
import { SHIFT_GENERATION_LEAD_MINUTES, inGenerationWindow, isShiftOn, normalizeWeekdays, shiftBounds, shiftTimesError, upcomingOccurrences } from './shift-time.util';

const RIDER_SELECT = {
  id: true,
  userId: true,
  riderType: true,
  employmentType: true,
  vehicleType: true,
  licensePlate: true,
  isActive: true,
  isVerified: true,
  deletedAt: true,
  department: true,
  city: true,
  user: { select: { displayName: true, email: true, phone: true } },
} satisfies Prisma.DeliveryProfileSelect;

const SHIFT_INCLUDE = {
  zone: { select: ZONE_VIEW_SELECT },
  riders: { orderBy: { createdAt: 'asc' }, include: { deliveryProfile: { select: RIDER_SELECT } } },
} satisfies Prisma.DeliveryShiftInclude;

type ShiftRow = Prisma.DeliveryShiftGetPayload<{ include: typeof SHIFT_INCLUDE }>;
type RiderRow = Prisma.DeliveryProfileGetPayload<{ select: typeof RIDER_SELECT }>;

export const SHIFT_LABEL: Record<ShiftType, string> = { PICKUP: 'Recojo', DELIVERY: 'Entrega', PRIORITY: 'Prioritario' };

/** Un repartidor puede recibir trabajo (activo, verificado, no borrado). */
export function riderAvailable(r: Pick<RiderRow, 'isActive' | 'isVerified' | 'deletedAt'> | null | undefined): boolean {
  return !!r && r.isActive && r.isVerified && !r.deletedAt;
}

function shiftTitle(s: { type: ShiftType; name: string | null; startTime: string; endTime: string; zone?: { name: string } | null; city: string }) {
  return s.name || `${SHIFT_LABEL[s.type]} ${s.zone?.name ?? s.city} ${s.startTime}–${s.endTime}`;
}

/** Link del panel al turno (BT7 del 05-11: antes iba a la lista). */
export const shiftLink = (id: string) => `/admin/delivery/shifts/${id}`;

/** Más rutas que esto por repartidor en una generación → aviso al admin. */
const MAX_RUNS_PER_RIDER = Number(process.env.SHIFT_MAX_RUNS_PER_RIDER) || 4;

/** Latido del cron (Redis): si al arrancar el último es más viejo que esto, el servidor estuvo apagado. */
const HEARTBEAT_KEY = 'cron:heartbeat';
const DOWNTIME_ALERT_MIN = Number(process.env.CRON_DOWNTIME_ALERT_MIN) || 5;
/**
 * B1 del 19-11: un turno de RECOJO que terminó sin generar sus rutas (servidor
 * apagado a la hora) se genera igual, tarde, si terminó hace menos de estas
 * horas y ningún otro turno de recojo de hoy cubre la zona. 0 = nunca (solo aviso).
 * Los turnos de ENTREGA que terminaron no se recuperan (sería repartir fuera de
 * horario): se avisa al admin y los paquetes salen en el próximo turno.
 */
export const SHIFT_CATCHUP_MAX_HOURS = Number(process.env.SHIFT_CATCHUP_MAX_HOURS ?? 3);

type GenerationState = ReturnType<typeof generationToday>;

/** ¿Dos turnos cubren alguna zona en común? (sin zona = toda la ciudad) */
export function shiftsShareZone(a: { zoneId: string | null }, b: { zoneId: string | null }): boolean {
  return !a.zoneId || !b.zoneId || a.zoneId === b.zoneId;
}

/**
 * Qué hacer con un turno de hoy que terminó sin generar (MISSED):
 * - DEFER: otro turno del mismo tipo que cubre la zona todavía se genera hoy (se lleva los pedidos).
 * - CATCH_UP: recojo que terminó hace poco: se genera ahora.
 * - ALERT_ONLY: entrega, o recojo que terminó hace más de SHIFT_CATCHUP_MAX_HOURS.
 */
export function missedShiftAction(
  s: { id: string; type: ShiftType; zoneId: string | null; endTime: string },
  sameTypeToday: { id: string; type: ShiftType; zoneId: string | null; state: GenerationState; startTime?: string }[],
  now = new Date(),
  maxHours = SHIFT_CATCHUP_MAX_HOURS,
): { action: 'COVERED'; byShiftId: string } | { action: 'DEFER'; byShiftId: string } | { action: 'CATCH_UP' } | { action: 'ALERT_ONLY' } {
  const others = sameTypeToday.filter((o) => o.id !== s.id && o.type === s.type && shiftsShareZone(o, s));
  // N6 del 19-11: un turno posterior de hoy que cubre la zona ya generó sus
  // rutas (p. ej. «Recojo La Paz (resto de zonas)», de toda la ciudad, se
  // recuperó a las 14:30): se llevó los pedidos de este turno.
  const covering = others.find((o) => o.state === 'DONE' && o.startTime && parseHHmm(o.startTime) >= parseHHmm(s.endTime));
  if (covering) return { action: 'COVERED', byShiftId: covering.id };
  const later = others.find((o) => o.state === 'PENDING');
  if (later) return { action: 'DEFER', byShiftId: later.id };
  if (s.type !== ShiftType.PICKUP || maxHours <= 0) return { action: 'ALERT_ONLY' };
  const endedMin = boliviaClock(now).minutes - parseHHmm(s.endTime);
  return endedMin >= 0 && endedMin <= maxHours * 60 ? { action: 'CATCH_UP' } : { action: 'ALERT_ONLY' };
}

/** Hora en que se generan las rutas del turno («08:45» para un turno de 09:00). */
export function generationTime(s: { startTime: string }) {
  return formatHHmm(Math.max(0, parseHHmm(s.startTime) - Math.max(0, SHIFT_GENERATION_LEAD_MINUTES)));
}

/**
 * Estado de la generación de HOY de un turno de recojo / entrega:
 * DONE (ya se generó), PENDING (todavía no llega la hora, o el cron la hace en
 * el próximo minuto), MISSED (el turno terminó y no se generó: p. ej. el
 * servidor estaba apagado a esa hora). null = prioritario, inactivo o no le toca hoy.
 */
export function generationToday(
  s: { type: ShiftType; isActive: boolean; weekdays: number[]; startTime: string; endTime: string; lastGeneratedOn: Date | null },
  now = new Date(),
): 'DONE' | 'PENDING' | 'MISSED' | null {
  if (s.type === ShiftType.PRIORITY || !s.isActive) return null;
  const c = boliviaClock(now);
  if (!s.weekdays.includes(c.weekday)) return null;
  if (s.lastGeneratedOn && s.lastGeneratedOn.getTime() >= c.date.getTime()) return 'DONE';
  return c.minutes >= parseHHmm(s.endTime) ? 'MISSED' : 'PENDING';
}

/**
 * ¿Toca otra vuelta de un turno que se repite (repeatEveryMinutes)? Mientras el
 * turno está en curso, ya se generó hoy, pasaron N minutos desde la última y
 * faltan más de 15 min para que termine.
 */
export function repeatDue(
  s: { repeatEveryMinutes?: number | null; lastGeneratedAt?: Date | null; lastGeneratedOn: Date | null; startTime: string; endTime: string; weekdays: number[] },
  now = new Date(),
): boolean {
  const every = s.repeatEveryMinutes ?? 0;
  if (!(every > 0)) return false;
  const c = boliviaClock(now);
  if (!s.weekdays.includes(c.weekday)) return false;
  if (!s.lastGeneratedOn || s.lastGeneratedOn.getTime() < c.date.getTime()) return false;
  if (c.minutes < parseHHmm(s.startTime) || c.minutes > parseHHmm(s.endTime) - 15) return false;
  return !s.lastGeneratedAt || now.getTime() - s.lastGeneratedAt.getTime() >= every * 60_000;
}

/**
 * Turnos del horario semanal de reparto (por ciudad y zona). El admin los arma
 * y les asigna repartidores (personal propio o asociados):
 * - PICKUP / DELIVERY: al empezar el turno (SHIFT_GENERATION_LEAD_MINUTES antes)
 *   el back genera las rutas estándar de esa zona y las reparte entre los
 *   repartidores del turno. El repartidor no elige ni acepta.
 * - PRIORITY: las motos del turno quedan en espera; cada envío prioritario se
 *   despacha solo a la moto libre más cercana (PriorityDispatchService).
 */
@Injectable()
export class ShiftsService implements OnModuleInit {
  private readonly logger = new Logger(ShiftsService.name);
  /** Último latido del cron antes de este arranque (para detectar que el servidor estuvo apagado). */
  private beatBeforeBoot: number | null = null;
  /** Turnos sin generar ya atendidos hoy (`id:día`), por si Redis no está. */
  private readonly missedHandled = new Set<string>();
  private missedDay = '';

  constructor(
    private readonly prisma: PrismaService,
    private readonly planner: RoutePlannerService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  /**
   * B1 del 19-11: al arrancar se lee el último latido del cron (antes de que el
   * cron lo pise) y, pasado el arranque, se avisa si el servidor estuvo apagado
   * y se recuperan los turnos de hoy que no se generaron.
   */
  async onModuleInit() {
    if (!isDeliveryEnabled()) return;
    if (process.env.NODE_ENV === 'test') return;
    const beat = await this.redis?.getJson<{ ts: number }>(HEARTBEAT_KEY).catch(() => null);
    this.beatBeforeBoot = beat?.ts ?? null;
    const t = setTimeout(() => this.bootCheck().catch((err) => this.logger.error(`Revisión de arranque de turnos: ${(err as Error)?.message ?? err}`)), 20_000);
    (t as { unref?: () => void }).unref?.();
  }

  // ------------------------------------------------------------ forma pública

  shape(s: ShiftRow, now = new Date()) {
    const { riders, lastGeneratedOn, deletedAt, ...rest } = s;
    return {
      ...rest,
      lastGeneratedOn: lastGeneratedOn ? isoDay(lastGeneratedOn) : null,
      // Hora a la que se arman las rutas (inicio − SHIFT_GENERATION_LEAD_MINUTES) y cómo va la de hoy
      generatesAt: s.type === ShiftType.PRIORITY ? null : generationTime(s),
      generationToday: generationToday(s, now),
      onNow: s.isActive && isShiftOn(s, now),
      riders: riders.map(({ deliveryProfile: r }) => ({
        id: r.id,
        displayName: resolveDisplayName(r.user),
        phone: r.user.phone ?? null,
        riderType: r.riderType,
        employmentType: r.employmentType,
        vehicleType: r.vehicleType,
        licensePlate: r.licensePlate,
        available: riderAvailable(r),
      })),
      next: s.isActive ? upcomingOccurrences(s, now, 7) : [],
    };
  }

  private async load(id: string) {
    const s = await this.prisma.deliveryShift.findUnique({ where: { id }, include: SHIFT_INCLUDE });
    if (!s || s.deletedAt) throw new NotFoundException('Turno no encontrado');
    return s;
  }

  // --------------------------------------------------------------------- admin

  async list(q: ListShiftsQueryDto) {
    const rows = await this.prisma.deliveryShift.findMany({
      where: {
        deletedAt: null,
        ...(q.includeInactive ? {} : { isActive: true }),
        ...(q.type ? { type: q.type } : {}),
        ...(q.department ? { department: q.department } : {}),
        ...(q.city ? { city: canonicalCity(q.city) } : {}),
        ...(q.zoneId ? { zoneId: q.zoneId } : {}),
        ...(q.riderId ? { riders: { some: { deliveryProfileId: q.riderId } } } : {}),
      },
      orderBy: [{ department: 'asc' }, { city: 'asc' }, { type: 'asc' }, { startTime: 'asc' }],
      include: SHIFT_INCLUDE,
    });
    const now = new Date();
    return rows.map((s) => this.shape(s, now));
  }

  async get(id: string) {
    return this.shape(await this.load(id));
  }

  /** Zona del turno: debe estar activa y ser de la misma área (ciudad) del turno. */
  private async assertZone(zoneId: string | null | undefined, area: string) {
    if (!zoneId) return null;
    const zone = await this.prisma.deliveryZone.findUnique({ where: { id: zoneId } });
    if (!zone || !zone.isActive) throw new BadRequestException('Zona de reparto no encontrada o inactiva');
    if (zone.area !== area) throw new BadRequestException('La zona no pertenece a la ciudad del turno');
    return zone;
  }

  /** Recojo y entrega salen del depósito del área: tiene que existir. */
  private async assertWarehouse(type: ShiftType, area: string) {
    if (type === ShiftType.PRIORITY) return;
    const w = await this.prisma.warehouse.findFirst({ where: { zone: area, isActive: true }, select: { id: true } });
    if (!w) throw new BadRequestException('No hay un depósito activo en esta ciudad: créalo antes de armar turnos de recojo o entrega');
  }

  /** Repartidores válidos para el turno: activos, verificados, de la ciudad y del tipo que corresponde. */
  private async assertRiders(type: ShiftType, area: string, ids: string[]) {
    if (!ids.length) return [] as RiderRow[];
    const rows = await this.prisma.deliveryProfile.findMany({ where: { id: { in: ids } }, select: RIDER_SELECT });
    const wanted = type === ShiftType.PRIORITY ? RiderType.PRIORITY : RiderType.STANDARD;
    for (const id of ids) {
      const r = rows.find((x) => x.id === id);
      const name = r ? resolveDisplayName(r.user) : id;
      if (!r || r.deletedAt) throw new BadRequestException(`Repartidor no encontrado: ${id}`);
      if (!r.isVerified || !r.isActive) throw new BadRequestException(`${name} no está verificado o está inactivo`);
      if (zoneKey(r.department, r.city) !== area) throw new BadRequestException(`${name} no opera en la ciudad del turno`);
      if (r.riderType !== wanted) {
        throw new BadRequestException(
          type === ShiftType.PRIORITY
            ? `${name} no es repartidor prioritario (moto): los turnos prioritarios son para riderType PRIORITY`
            : `${name} es repartidor prioritario: los turnos de recojo y entrega son para riderType STANDARD`,
        );
      }
    }
    return rows;
  }

  async create(dto: CreateShiftDto) {
    const city = canonicalCity(dto.city);
    const area = zoneKey(dto.department, city);
    const weekdays = normalizeWeekdays(dto.weekdays);
    const err = shiftTimesError({ weekdays, startTime: dto.startTime, endTime: dto.endTime });
    if (err) throw new BadRequestException(err);
    await this.assertZone(dto.zoneId, area);
    await this.assertWarehouse(dto.type, area);
    const riderIds = dto.riderIds ?? [];
    await this.assertRiders(dto.type, area, riderIds);
    const created = await this.prisma.deliveryShift.create({
      data: {
        type: dto.type,
        name: dto.name?.trim() || null,
        department: dto.department,
        city,
        area,
        zoneId: dto.zoneId ?? null,
        weekdays,
        startTime: dto.startTime.padStart(5, '0'),
        endTime: dto.endTime.padStart(5, '0'),
        repeatEveryMinutes: dto.type === ShiftType.PRIORITY ? null : dto.repeatEveryMinutes ?? null,
        isActive: dto.isActive ?? true,
        riders: { create: riderIds.map((id) => ({ deliveryProfileId: id })) },
      },
    });
    await this.notifyRiders(riderIds, created.id, 'Nuevo turno asignado');
    return this.get(created.id);
  }

  async update(id: string, dto: UpdateShiftDto) {
    const s = await this.load(id);
    const weekdays = dto.weekdays ? normalizeWeekdays(dto.weekdays) : s.weekdays;
    const startTime = (dto.startTime ?? s.startTime).padStart(5, '0');
    const endTime = (dto.endTime ?? s.endTime).padStart(5, '0');
    const err = shiftTimesError({ weekdays, startTime, endTime });
    if (err) throw new BadRequestException(err);
    if (dto.zoneId !== undefined) await this.assertZone(dto.zoneId, s.area);
    if (dto.isActive === true) await this.assertWarehouse(s.type, s.area);
    await this.prisma.deliveryShift.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name?.trim() || null } : {}),
        ...(dto.zoneId !== undefined ? { zoneId: dto.zoneId } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.repeatEveryMinutes !== undefined && s.type !== ShiftType.PRIORITY ? { repeatEveryMinutes: dto.repeatEveryMinutes } : {}),
        weekdays,
        startTime,
        endTime,
      },
    });
    const changedTimes = dto.weekdays || dto.startTime || dto.endTime;
    if (changedTimes) await this.notifyRiders(s.riders.map((r) => r.deliveryProfileId), id, 'Tu turno cambió de horario');
    return this.get(id);
  }

  /** Reemplaza la lista de repartidores del turno. */
  async setRiders(id: string, riderIds: string[]) {
    const s = await this.load(id);
    await this.assertRiders(s.type, s.area, riderIds);
    const before = new Set(s.riders.map((r) => r.deliveryProfileId));
    await this.prisma.$transaction([
      this.prisma.deliveryShiftRider.deleteMany({ where: { shiftId: id, deliveryProfileId: { notIn: riderIds } } }),
      ...riderIds
        .filter((r) => !before.has(r))
        .map((r) => this.prisma.deliveryShiftRider.create({ data: { shiftId: id, deliveryProfileId: r } })),
    ]);
    await this.notifyRiders(riderIds.filter((r) => !before.has(r)), id, 'Nuevo turno asignado');
    return this.get(id);
  }

  /** Borra el turno (queda en la base como histórico; sus rutas ya generadas siguen). */
  async remove(id: string) {
    await this.load(id);
    await this.prisma.deliveryShift.update({ where: { id }, data: { isActive: false, deletedAt: new Date() } });
    return { message: 'Turno eliminado. Las rutas que ya se generaron siguen su curso.' };
  }

  /** Genera AHORA las rutas del turno (botón del admin, p. ej. si se agregaron pedidos tarde). */
  async generateNow(id: string, actorUserId: string | null) {
    const s = await this.load(id);
    if (s.type === ShiftType.PRIORITY) throw new BadRequestException('Los turnos prioritarios no generan rutas: cada envío se despacha solo a una moto');
    if (!s.isActive) throw new BadRequestException('El turno está desactivado');
    const now = new Date();
    const result = await this.generateForShift(s, now, actorUserId);
    // BT10 del 05-11: si ya llegó la hora de generar del turno de hoy, «Generar
    // ahora» cuenta como la generación del día (el detalle deja de decir
    // «Todavía no»). Antes de esa hora no: la automática sigue tomando lo que
    // las tiendas dejen listo después.
    const c = boliviaClock(now);
    if (s.weekdays.includes(c.weekday) && c.minutes >= parseHHmm(s.startTime) - Math.max(0, SHIFT_GENERATION_LEAD_MINUTES)) {
      await this.prisma.deliveryShift.updateMany({
        where: { id: s.id, OR: [{ lastGeneratedOn: null }, { lastGeneratedOn: { lt: c.date } }] },
        data: { lastGeneratedOn: c.date },
      });
    }
    return result;
  }

  // ---------------------------------------------------------------- repartidor

  async riderShifts(userId: string) {
    const profile = await this.prisma.deliveryProfile.findUnique({ where: { userId } });
    if (!profile || profile.deletedAt) throw new ForbiddenException('No eres repartidor');
    const rows = await this.prisma.deliveryShift.findMany({
      where: { deletedAt: null, isActive: true, riders: { some: { deliveryProfileId: profile.id } } },
      orderBy: [{ startTime: 'asc' }],
      include: SHIFT_INCLUDE,
    });
    const now = new Date();
    const shifts = rows.map((s) => this.shape(s, now));
    const current = shifts.find((s) => s.onNow) ?? null;
    return { onDuty: !!current && riderAvailable(profile), current, shifts };
  }

  // ----------------------------------------------------- generación por turno

  /** Cada minuto: genera las rutas de los turnos de recojo / entrega que empiezan. */
  @DeliveryCron(CronExpression.EVERY_MINUTE)
  async shiftJob(now = new Date()) {
    await this.redis?.setJson(HEARTBEAT_KEY, { ts: now.getTime() }, 7 * 24 * 60 * 60).catch(() => false);
    const clock = boliviaClock(now);
    const shifts = await this.prisma.deliveryShift.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        type: { in: [ShiftType.PICKUP, ShiftType.DELIVERY] },
        weekdays: { has: clock.weekday },
        OR: [{ lastGeneratedOn: null }, { lastGeneratedOn: { lt: clock.date } }],
      },
      include: SHIFT_INCLUDE,
    });
    for (const s of shifts) {
      if (!inGenerationWindow(s, now)) continue;
      const claim = await this.prisma.deliveryShift.updateMany({
        where: { id: s.id, OR: [{ lastGeneratedOn: null }, { lastGeneratedOn: { lt: clock.date } }] },
        data: { lastGeneratedOn: clock.date, lastGeneratedAt: now },
      });
      if (!claim.count) continue;
      try {
        const r = await this.generateForShift(s, now, null);
        this.logger.log(`Turno ${shiftTitle(s)}: ${r.message} (${r.assigned} asignada(s))`);
      } catch (err) {
        if (err instanceof RoutesGenerationBusyException) {
          // Otra generación del mismo depósito en curso: se reintenta el próximo minuto
          await this.prisma.deliveryShift.updateMany({ where: { id: s.id, lastGeneratedOn: clock.date }, data: { lastGeneratedOn: s.lastGeneratedOn } });
          continue;
        }
        this.logger.error(`Falló la generación del turno ${s.id}`, err as any);
        await this.notifyAdmins('No se generaron las rutas de un turno', `${shiftTitle(s)}: ${(err as Error)?.message ?? err}. Usa «Generar ahora» en el turno.`, shiftLink(s.id));
      }
    }
    await this.repeatGeneration(now).catch((err) => this.logger.error(`Recojo repetido de los turnos: ${(err as Error)?.message ?? err}`));
    await this.recoverMissed(now).catch((err) => this.logger.error(`Recuperación de turnos sin generar: ${(err as Error)?.message ?? err}`));
  }

  /**
   * Recojo «todo el día» (19-11-2026: 1 vehículo recoge en las tiendas todo el
   * día y lleva al depósito). Un turno con `repeatEveryMinutes` vuelve a armar
   * rutas cada N minutos mientras dura, con los pedidos que las tiendas dejaron
   * listos desde la última vuelta. Las rutas nuevas le llegan al repartidor del
   * turno en cola (`queuePosition`). No genera en los últimos 15 min del turno.
   */
  async repeatGeneration(now = new Date()) {
    const clock = boliviaClock(now);
    const shifts = await this.prisma.deliveryShift.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        type: { in: [ShiftType.PICKUP, ShiftType.DELIVERY] },
        repeatEveryMinutes: { gt: 0 },
        weekdays: { has: clock.weekday },
        lastGeneratedOn: clock.date,
      },
      include: SHIFT_INCLUDE,
    });
    let generated = 0;
    for (const s of shifts) {
      const every = s.repeatEveryMinutes ?? 0;
      if (!repeatDue(s, now)) continue;
      const claim = await this.prisma.deliveryShift.updateMany({
        where: { id: s.id, OR: [{ lastGeneratedAt: null }, { lastGeneratedAt: { lte: new Date(now.getTime() - every * 60_000) } }] },
        data: { lastGeneratedAt: now },
      });
      if (!claim.count) continue;
      try {
        const r = await this.generateForShift(s, now, null);
        if (r.runs) {
          generated += r.runs;
          this.logger.log(`Turno ${shiftTitle(s)} (cada ${every} min): ${r.message} (${r.assigned} asignada(s))`);
        }
      } catch (err) {
        if (err instanceof RoutesGenerationBusyException) {
          await this.prisma.deliveryShift.updateMany({ where: { id: s.id, lastGeneratedAt: now }, data: { lastGeneratedAt: s.lastGeneratedAt } });
          continue;
        }
        this.logger.error(`Falló la generación repetida del turno ${s.id}: ${(err as Error)?.message ?? err}`);
      }
    }
    return generated;
  }

  /** Pasado el arranque: aviso de servidor apagado + turnos de hoy sin generar. */
  async bootCheck(now = new Date()) {
    const prev = this.beatBeforeBoot;
    if (prev && now.getTime() - prev > DOWNTIME_ALERT_MIN * 60_000) {
      const prevClock = boliviaClock(new Date(prev));
      const daysAgo = Math.round((boliviaClock(now).date.getTime() - prevClock.date.getTime()) / (24 * 60 * 60 * 1000));
      const fromDay = daysAgo <= 0 ? '' : daysAgo === 1 ? 'ayer ' : `${boliviaDayLabel(prevClock.date, now)} `;
      const missed = await this.missedToday(now);
      const names = missed.map((m) => `«${shiftTitle(m)}» (${generationTime(m)})`);
      const msg = `Las tareas programadas (rutas de turnos, despacho de prioritarios, escrow) no corrieron desde ${fromDay}${formatHHmm(prevClock.minutes)} hasta ${formatHHmm(boliviaClock(now).minutes)}.` +
        (names.length ? ` Turnos de hoy que no se generaron a su hora: ${names.join(', ')}.` : '') +
        ' Revisa que el proceso del back esté supervisado (pm2 / servicio) para que no se apague.';
      this.logger.warn(`Arranque tras ${Math.round((now.getTime() - prev) / 60_000)} min sin cron. ${msg}`);
      await this.notifyAdmins('El servidor estuvo apagado', msg, '/admin/delivery/shifts');
    }
    await this.recoverMissed(now);
  }

  /** Turnos de recojo / entrega de hoy que terminaron sin generar sus rutas. */
  private async missedToday(now: Date) {
    const clock = boliviaClock(now);
    const rows = await this.prisma.deliveryShift.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        type: { in: [ShiftType.PICKUP, ShiftType.DELIVERY] },
        weekdays: { has: clock.weekday },
        OR: [{ lastGeneratedOn: null }, { lastGeneratedOn: { lt: clock.date } }],
      },
      include: SHIFT_INCLUDE,
    });
    return rows.filter((r) => generationToday(r, now) === 'MISSED');
  }

  /**
   * B1 del 19-11: turnos de hoy que terminaron sin generar sus rutas (el cron
   * de las 08:45 no corrió porque el servidor no estaba arriba). Un aviso por
   * turno por día al admin y, si es un recojo que terminó hace poco y ningún
   * otro turno de hoy cubre la zona, se generan ahora (missedShiftAction).
   */
  async recoverMissed(now = new Date()) {
    const missed = await this.missedToday(now);
    if (!missed.length) return { missed: 0, caughtUp: 0 };
    const clock = boliviaClock(now);
    const day = isoDay(clock.date);
    if (this.missedDay !== day) {
      this.missedHandled.clear();
      this.missedDay = day;
    }
    const sameDay = await this.prisma.deliveryShift.findMany({
      where: { isActive: true, deletedAt: null, type: { in: [ShiftType.PICKUP, ShiftType.DELIVERY] }, weekdays: { has: clock.weekday } },
      select: { id: true, type: true, zoneId: true, area: true, name: true, isActive: true, weekdays: true, startTime: true, endTime: true, lastGeneratedOn: true, city: true, zone: { select: { name: true } } },
    });
    let caughtUp = 0;
    // El que terminó último primero (cubre más pedidos listos)
    for (const s of [...missed].sort((a, b) => parseHHmm(b.endTime) - parseHHmm(a.endTime))) {
      const key = `${s.id}:${day}`;
      if (this.missedHandled.has(key)) continue;
      this.missedHandled.add(key);
      if (this.redis && !(await this.redis.acquire(`shift:missed:${key}`, 26 * 60 * 60_000))) continue;
      const title = shiftTitle(s);
      const others = sameDay.filter((o) => o.area === s.area).map((o) => ({ ...o, state: generationToday(o, now) }));
      const decision = missedShiftAction(s, others, now);
      if (decision.action === 'COVERED') {
        const by = sameDay.find((o) => o.id === decision.byShiftId)!;
        // Cuenta como generado hoy (el detalle deja de decir «sin generar»): sus pedidos ya salieron en el otro turno
        await this.prisma.deliveryShift.updateMany({
          where: { id: s.id, OR: [{ lastGeneratedOn: null }, { lastGeneratedOn: { lt: clock.date } }] },
          data: { lastGeneratedOn: clock.date },
        });
        this.logger.warn(`Turno ${title} sin generar a las ${generationTime(s)}: sus pedidos los tomó ${shiftTitle(by)} (que cubre la zona)`);
        continue;
      }
      if (decision.action === 'DEFER') {
        const by = sameDay.find((o) => o.id === decision.byShiftId)!;
        this.logger.warn(`Turno ${title} sin generar hoy (${generationTime(s)}): lo toma ${shiftTitle(by)} a las ${generationTime(by)}`);
        await this.notifyAdmins(
          'No se generaron las rutas de un turno',
          `${title}: sus rutas no se generaron a las ${generationTime(s)} (el servidor no estaba encendido). Los pedidos salen en «${shiftTitle(by)}» (${generationTime(by)}).`,
          shiftLink(s.id),
        );
        continue;
      }
      if (decision.action === 'CATCH_UP') {
        const claim = await this.prisma.deliveryShift.updateMany({
          where: { id: s.id, OR: [{ lastGeneratedOn: null }, { lastGeneratedOn: { lt: clock.date } }] },
          data: { lastGeneratedOn: clock.date },
        });
        if (!claim.count) continue;
        try {
          const r = await this.generateForShift(s, now, null);
          caughtUp++;
          // Para los turnos que siguen en esta vuelta, este ya está generado (COVERED)
          const row = sameDay.find((o) => o.id === s.id);
          if (row) row.lastGeneratedOn = clock.date;
          this.logger.warn(`Turno ${title} generado TARDE (${formatHHmm(clock.minutes)} en lugar de ${generationTime(s)}): ${r.message} (${r.assigned} asignada(s))`);
          if (r.runs > 0) {
            await this.notifyAdmins(
              'Rutas de recojo generadas tarde',
              `${title}: las rutas no se generaron a las ${generationTime(s)} (el servidor no estaba encendido). Se generaron ahora, a las ${formatHHmm(clock.minutes)}: ${r.runs} ruta(s), ${r.assigned} asignada(s) a los repartidores del turno. Confirma con ellos que pueden hacerlas hoy.`,
              shiftLink(s.id),
            );
          }
        } catch (err) {
          await this.prisma.deliveryShift.updateMany({ where: { id: s.id, lastGeneratedOn: clock.date }, data: { lastGeneratedOn: s.lastGeneratedOn } });
          this.logger.error(`Falló la generación tardía del turno ${s.id}: ${(err as Error)?.message ?? err}`);
          await this.notifyAdmins('No se generaron las rutas de un turno', `${title}: ${(err as Error)?.message ?? err}. Usa «Generar ahora» en el turno.`, shiftLink(s.id));
        }
        continue;
      }
      const kind = s.type === ShiftType.PICKUP ? 'se recogen' : 'salen a reparto';
      this.logger.warn(`Turno ${title} sin generar hoy (${generationTime(s)}, terminó a las ${s.endTime})`);
      await this.notifyAdmins(
        'No se generaron las rutas de un turno',
        `${title}: sus rutas no se generaron hoy a las ${generationTime(s)} (el servidor no estaba encendido) y el turno ya terminó. Los pedidos ${kind} en el próximo turno; usa «Generar ahora» si hay repartidores disponibles.`,
        shiftLink(s.id),
      );
    }
    return { missed: missed.length, caughtUp };
  }

  /** Genera las rutas del turno en su depósito y se las asigna a sus repartidores. */
  async generateForShift(s: ShiftRow, now: Date, actorUserId: string | null) {
    const w = await this.prisma.warehouse.findFirst({ where: { zone: s.area, isActive: true }, orderBy: { createdAt: 'asc' } });
    if (!w) throw new BadRequestException('No hay un depósito activo en esta ciudad');
    const { startAt } = shiftBounds(s, boliviaClock(now).date);
    const result: GenerationResult = await this.planner.generate(w.id, {
      auto: true,
      actorUserId,
      types: [s.type === ShiftType.PICKUP ? RunType.PICKUP : RunType.DELIVERY],
      zoneId: s.zoneId,
      shiftId: s.id,
      startAt: startAt.getTime() > now.getTime() ? startAt : now,
      // Entregas: una ruta por repartidor del turno como mínimo (19-11: 2 vehículos por ciudad)
      minRuns: s.type === ShiftType.DELIVERY ? s.riders.map((r) => r.deliveryProfile).filter((r) => riderAvailable(r) && r.riderType === RiderType.STANDARD).length : undefined,
    });
    const assigned = await this.assignRuns(result.runIds, s);
    return { message: result.message, runs: result.runIds.length, assigned, runIds: result.runIds };
  }

  /**
   * Reparte las rutas entre los repartidores del turno (el que tiene menos
   * rutas abiertas primero). Sin repartidores, las rutas quedan PLANNED y se
   * avisa al admin para que las asigne. Cada repartidor recibe UN aviso con
   * todas sus rutas nuevas (BT6 del 05-11: Jorge recibió 9 seguidas).
   */
  async assignRuns(runIds: string[], s: Pick<ShiftRow, 'id' | 'type' | 'name' | 'startTime' | 'endTime' | 'city' | 'zone' | 'riders'>) {
    if (!runIds.length) return 0;
    const riders = s.riders.map((r) => r.deliveryProfile).filter((r) => riderAvailable(r) && r.riderType === RiderType.STANDARD);
    const title = shiftTitle(s);
    if (!riders.length) {
      await this.notifyAdmins('Turno sin repartidores', `${title}: se generaron ${runIds.length} ruta(s) y el turno no tiene repartidores disponibles. Asígnalas desde el panel.`, shiftLink(s.id));
      return 0;
    }
    const open = await this.prisma.deliveryRun.groupBy({
      by: ['riderId'],
      where: { riderId: { in: riders.map((r) => r.id) }, status: { in: ACTIVE_RUN_STATUSES } },
      _count: { _all: true },
    });
    const load = new Map(riders.map((r) => [r.id, open.find((o) => o.riderId === r.id)?._count._all ?? 0]));
    const given = new Map<string, string[]>(); // repartidor → rutas nuevas
    let assigned = 0;
    for (const runId of runIds) {
      const rider = [...riders].sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0))[0];
      const res = await this.prisma.deliveryRun.updateMany({
        where: { id: runId, status: RunStatus.PLANNED, riderId: null },
        data: { status: RunStatus.ASSIGNED, riderId: rider.id, assignedAt: new Date() },
      });
      if (!res.count) continue;
      load.set(rider.id, (load.get(rider.id) ?? 0) + 1);
      given.set(rider.id, [...(given.get(rider.id) ?? []), runId]);
      assigned++;
    }
    if (!assigned) return 0;

    const packages = await this.packagesByRun([...given.values()].flat());
    const kind = s.type === ShiftType.PICKUP ? 'recojo' : 'entrega';
    for (const [riderId, ids] of given) {
      const rider = riders.find((r) => r.id === riderId)!;
      const total = ids.reduce((acc, id) => acc + (packages.get(id) ?? 0), 0);
      const pk = `${total} paquete${total === 1 ? '' : 's'}`;
      if (ids.length === 1) {
        await this.notify(rider.userId, 'Ruta asignada', `${title}: tienes una ruta de ${kind} (${pk}). Ábrela en Mis rutas.`, `/delivery/runs/${ids[0]}`);
      } else {
        await this.notify(rider.userId, 'Rutas asignadas', `${title}: tienes ${ids.length} rutas de ${kind} (${pk}). Ábrelas en Mis rutas.`, '/delivery/runs');
      }
    }
    // Muchas rutas para pocos repartidores: el turno necesita gente
    const perRider = assigned / riders.length;
    if (perRider > MAX_RUNS_PER_RIDER) {
      await this.notifyAdmins(
        'Turno con pocos repartidores',
        `${title}: se armaron ${assigned} rutas de ${kind} para ${riders.length} repartidor(es) (${Math.ceil(perRider)} cada uno). Agrega repartidores al turno o reasigna rutas.`,
        shiftLink(s.id),
      );
    }
    return assigned;
  }

  /** Paquetes (órdenes) de cada ruta: recojo = órdenes de la parada; entrega = órdenes pagadas del envío. */
  private async packagesByRun(runIds: string[]) {
    const out = new Map<string, number>();
    if (!runIds.length) return out;
    const stops = await this.prisma.runStop.findMany({
      where: { runId: { in: runIds }, type: { in: [StopType.STORE_PICKUP, StopType.BUYER_DROPOFF] } },
      select: {
        runId: true,
        type: true,
        _count: { select: { orders: true } },
        shipment: { select: { _count: { select: { orders: { where: { paymentStatus: { not: PaymentStatus.AWAITING_QR } } } } } } },
      },
    });
    for (const st of stops) {
      const n = st.type === StopType.STORE_PICKUP ? st._count.orders : st.shipment?._count.orders ?? 0;
      out.set(st.runId, (out.get(st.runId) ?? 0) + n);
    }
    return out;
  }

  /**
   * Rutas generadas a mano por el operador del depósito: se asignan a los
   * repartidores de un turno de ese tipo que esté en curso en el área (y zona).
   */
  async assignToOnDutyShift(runIds: string[], type: RunType, area: string) {
    if (!runIds.length || type === RunType.PRIORITY) return 0;
    const shiftType = type === RunType.PICKUP ? ShiftType.PICKUP : ShiftType.DELIVERY;
    const clock = boliviaClock();
    const shifts = (
      await this.prisma.deliveryShift.findMany({
        where: { type: shiftType, area, isActive: true, deletedAt: null, weekdays: { has: clock.weekday } },
        include: SHIFT_INCLUDE,
      })
    ).filter((s) => isShiftOn(s));
    if (!shifts.length) return 0;
    const runs = await this.prisma.deliveryRun.findMany({ where: { id: { in: runIds } }, select: { id: true, zoneId: true } });
    // Agrupadas por turno: un aviso por repartidor con todas sus rutas
    const byShift = new Map<string, string[]>();
    for (const run of runs) {
      const shift = shifts.find((s) => s.zoneId && s.zoneId === run.zoneId) ?? shifts.find((s) => !s.zoneId);
      if (shift) byShift.set(shift.id, [...(byShift.get(shift.id) ?? []), run.id]);
    }
    let assigned = 0;
    for (const [shiftId, ids] of byShift) assigned += await this.assignRuns(ids, shifts.find((s) => s.id === shiftId)!);
    return assigned;
  }

  // ------------------------------------------------------------------- avisos

  private async notify(userId: string, title: string, message: string, link: string) {
    try {
      await this.notifications.createNotification(userId, title, message, 'DELIVERY', link);
    } catch (err) {
      this.logger.error(`No se pudo notificar a ${userId}: ${title}`, err as any);
    }
  }

  private async notifyRiders(profileIds: string[], shiftId: string, title: string) {
    if (!profileIds.length) return;
    const s = await this.prisma.deliveryShift.findUnique({ where: { id: shiftId }, include: { zone: { select: { name: true } } } });
    if (!s) return;
    const riders = await this.prisma.deliveryProfile.findMany({ where: { id: { in: profileIds } }, select: { userId: true } });
    const days = s.weekdays.map((d) => ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'][d - 1]).join(', ');
    for (const r of riders) await this.notify(r.userId, title, `${shiftTitle(s)} · ${days}`, '/delivery/me/shifts');
  }

  async notifyAdmins(title: string, message: string, link = '/admin/delivery/shifts') {
    const admins = await this.prisma.user.findMany({ where: { roles: { has: Role.ADMIN }, deletedAt: null }, select: { id: true }, take: 20 });
    for (const a of admins) await this.notify(a.id, title, message, link);
  }
}
