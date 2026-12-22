import { assertStoreVisible, sellingStoresWhere } from '../plans/store-availability';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue, Process, Processor } from '@nestjs/bull';
import { Cron } from '@nestjs/schedule';
import { CronTime } from 'cron';
import { createHash } from 'node:crypto';
import type { Job, Queue } from 'bull';
import { LiveSchedule, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { NotificationsService } from '../notifications/notifications.service';
import { resolveSellerTerms } from '../plans/commission.util';
import { assertLiveEligibility } from './live-eligibility';
import { CreateLiveScheduleDto, UpdateLiveScheduleDto } from './dto/live-schedule.dto';

export const LIVE_TIMEZONE = 'America/La_Paz';
const QUEUE = 'live-notifications';
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const ABANDONED_AFTER = 2 * DAY;
const dateKey = (date: Date) => date.toISOString().slice(0, 10);
const linkTo = (id: string) => `/lives/${id}`;
const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: LIVE_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

export function scheduleOccurrences(schedule: Pick<LiveSchedule, 'startTime' | 'weekdays' | 'startsOn' | 'endsOn'>, now: Date) {
  const [hour, minute] = schedule.startTime.split(':').map(Number);
  const cron = new CronTime(`${minute} ${hour} * * ${schedule.weekdays.join(',')}`, LIVE_TIMEZONE);
  const horizon = now.getTime() + 7 * DAY;
  const result: Date[] = [];
  let next = cron.getNextDateFrom(now, LIVE_TIMEZONE).toJSDate();
  while (next.getTime() <= horizon) {
    const day = localDate.format(next);
    if (day >= dateKey(schedule.startsOn) && (!schedule.endsOn || day <= dateKey(schedule.endsOn))) result.push(next);
    next = cron.getNextDateFrom(next, LIVE_TIMEZONE).toJSDate();
  }
  return result;
}

function occurrenceId(scheduleId: string, date: Date) {
  const hash = createHash('sha256').update(`${scheduleId}:${date.toISOString()}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function parseDay(value: string) {
  const day = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || dateKey(day) !== value) throw new BadRequestException('Fecha inválida');
  return day;
}

@Injectable()
@Processor(QUEUE)
export class LiveProgrammingService {
  private readonly logger = new Logger(LiveProgrammingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @InjectQueue(QUEUE) private readonly queue: Queue,
    private readonly redis?: RedisService,
  ) {}

  private async seller(userId: string, requireEligibility = false) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!seller || seller.deletedAt) throw new ForbiddenException('Necesitas una tienda para hacer lives');
    if (requireEligibility) await assertLiveEligibility(this.prisma, seller.id, seller.followersCount);
    return seller;
  }

  async schedules(userId: string) {
    const seller = await this.seller(userId);
    return this.prisma.liveSchedule.findMany({ where: { sellerId: seller.id }, orderBy: { createdAt: 'desc' } });
  }

  async publicSchedules(sellerId: string) {
    return this.prisma.liveSchedule.findMany({ where: { sellerId, isActive: true, seller: { deletedAt: null, user: { status: 'ACTIVE' }, ...await sellingStoresWhere(this.prisma) } } });
  }

  private scheduleFields(dto: UpdateLiveScheduleDto, previous?: LiveSchedule) {
    const { startsOn, endsOn, ...fields } = dto;
    if (fields.weekdays === null || fields.startTime === null || fields.title === null || fields.isActive === null || fields.tags === null || startsOn === null) {
      throw new BadRequestException('Campos obligatorios del horario inválidos');
    }
    const start = startsOn ? parseDay(startsOn) : previous?.startsOn;
    const end = endsOn === undefined ? previous?.endsOn : endsOn === null ? null : parseDay(endsOn);
    if (!start || (end && start > end)) throw new BadRequestException('La fecha inicial debe ser anterior o igual a la final');
    return { ...fields, startsOn: start, endsOn: end, timezone: LIVE_TIMEZONE };
  }

  async createSchedule(userId: string, dto: CreateLiveScheduleDto) {
    const seller = await this.seller(userId, true);
    return this.prisma.$transaction(async (tx) => {
      const schedule = await tx.liveSchedule.create({ data: { ...this.scheduleFields(dto), title: dto.title, weekdays: dto.weekdays, startTime: dto.startTime, sellerId: seller.id } });
      await this.generate(tx, schedule, new Date());
      return schedule;
    });
  }

  private async lockSchedule(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "LiveSchedule" WHERE "id" = ${id} FOR UPDATE`;
    return tx.liveSchedule.findUnique({ where: { id } });
  }

  async updateSchedule(userId: string, id: string, dto: UpdateLiveScheduleDto, remove = false) {
    const seller = await this.seller(userId, !remove);
    const result = await this.prisma.$transaction(async (tx) => {
      const previous = await this.lockSchedule(tx, id);
      if (!previous || previous.sellerId !== seller.id) throw new NotFoundException('Horario no encontrado');
      const now = new Date();
      const schedule = await tx.liveSchedule.update({
        where: { id },
        data: remove ? { isActive: false } : { ...this.scheduleFields(dto, previous), ...(dto.isActive && !previous.isActive ? { missedCount: 0 } : {}) },
      });
      const where = { scheduleId: id, status: 'SCHEDULED', scheduledAt: { gt: now } } as const;
      await tx.$queryRaw`SELECT "id" FROM "Live" WHERE "scheduleId" = ${id}
        AND "status" = 'SCHEDULED' AND "scheduledAt" > ${now} FOR UPDATE`;
      const affected = await tx.live.findMany({ where, select: { id: true, title: true, reminders: { select: { userId: true } } } });
      if (schedule.isActive) {
        if (!previous.isActive) {
          await tx.live.deleteMany({ where: { scheduleId: id, status: 'CANCELLED', scheduledAt: { gt: now }, endedReason: { in: ['Horario pausado', 'Horario pausado o eliminado'] }, reminders: { none: {} } } });
        }
        await tx.live.deleteMany({ where: { ...where, reminders: { none: {} } } });
        await this.generate(tx, schedule, now);
      } else {
        await tx.live.updateMany({ where, data: { status: 'CANCELLED', endedAt: now, endedReason: 'Horario pausado o eliminado' } });
      }
      if (remove) await tx.liveSchedule.delete({ where: { id } });
      return { schedule, affected };
    });
    for (const live of result.affected) {
      await this.notifyAudience(live.reminders.map((r) => r.userId), live.id, result.schedule.isActive ? 'Cambió el horario recurrente' : 'Live cancelado', live.title);
    }
    return remove ? { ok: true } : result.schedule;
  }

  private async generate(tx: Prisma.TransactionClient, schedule: LiveSchedule, now: Date) {
    if (!schedule.isActive) return;
    const dates = scheduleOccurrences(schedule, now);
    const existing = await tx.live.findMany({ where: { scheduleId: schedule.id, scheduledAt: { in: dates } }, select: { scheduledAt: true } });
    const occupied = new Set(existing.map((row) => row.scheduledAt?.getTime()));
    const { id, sellerId, title, description, coverUrl, categoryId, tags } = schedule;
    const data = dates.filter((date) => !occupied.has(date.getTime())).map((scheduledAt) => ({
      id: occurrenceId(id, scheduledAt), scheduleId: id, sellerId, title, description, coverUrl, categoryId, tags, scheduledAt, status: 'SCHEDULED' as const,
    }));
    if (data.length) await tx.live.createMany({ data, skipDuplicates: true });
  }

  @Cron('0 5 0 * * *', { timeZone: LIVE_TIMEZONE })
  async generateUpcoming() {
    const schedules = await this.prisma.liveSchedule.findMany({ where: { isActive: true }, select: { id: true } });
    for (const { id } of schedules) {
      await this.prisma.$transaction(async (tx) => {
        const schedule = await this.lockSchedule(tx, id);
        if (schedule?.isActive && (await resolveSellerTerms(tx, schedule.sellerId)).canSell) {
          await this.generate(tx, schedule, new Date());
        }
      });
    }
  }

  @Cron('0 * * * * *')
  async cancelMissed() {
    const now = new Date();
    const cutoff = new Date(now.getTime() - 120 * MINUTE);
    const missed = await this.prisma.live.findMany({
      where: { status: 'SCHEDULED', scheduledAt: { lt: cutoff } },
      select: { id: true, scheduleId: true, scheduledAt: true, seller: { select: { userId: true } } },
      orderBy: { scheduledAt: 'asc' },
    });
    for (const live of missed) {
      const result = await this.prisma.$transaction(async (tx) => {
        const schedule = live.scheduleId ? await this.lockSchedule(tx, live.scheduleId) : null;
        const claim = await tx.live.updateMany({
          where: { id: live.id, status: 'SCHEDULED', scheduledAt: { lt: cutoff } },
          data: { status: 'CANCELLED', endedAt: now, endedReason: 'El live no inició' },
        });
        if (!claim.count) return null;
        const newerStart = schedule && await tx.live.findFirst({
          where: {
            scheduleId: schedule.id, startedAt: { not: null },
            scheduledAt: { gt: live.scheduledAt ?? cutoff },
          },
          select: { id: true },
        });
        const paused = !newerStart && schedule?.isActive && schedule.missedCount >= 2;
        const cancelled = [live.id];
        if (schedule && !newerStart) {
          await tx.liveSchedule.update({
            where: { id: schedule.id },
            data: { missedCount: { increment: 1 }, ...(paused ? { isActive: false } : {}) },
          });
          if (paused) {
            const where = { scheduleId: schedule.id, status: 'SCHEDULED', scheduledAt: { gt: now } } as const;
            const future = await tx.live.updateManyAndReturn({
              where, data: { status: 'CANCELLED', endedAt: now, endedReason: 'Horario pausado' }, select: { id: true },
            });
            cancelled.push(...future.map(({ id }) => id));
          }
        }
        return { paused, cancelled };
      });
      if (!result) continue;
      for (const id of result.cancelled) await this.notifyReminders(id, 'Live cancelado');
      if (result.paused) await this.notifyAudience([live.seller.userId], live.id, 'Horario pausado', 'Tres lives programados seguidos no iniciaron.');
    }
  }

  /** Lives sin fecha que se prepararon y nunca se iniciaron. */
  @Cron('30 10 * * * *')
  async cancelAbandoned() {
    const now = new Date();
    const { count } = await this.prisma.live.updateMany({
      where: {
        status: 'SCHEDULED', scheduledAt: null, startedAt: null, scheduleId: null,
        updatedAt: { lt: new Date(now.getTime() - ABANDONED_AFTER) },
      },
      data: { status: 'CANCELLED', endedAt: now, endedReason: 'El live no inició' },
    });
    if (count) this.logger.log(`Lives sin iniciar cancelados: ${count}`);
  }

  async remind(userId: string, liveId: string, enabled: boolean) {
    const live = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Live" WHERE "id" = ${liveId} FOR UPDATE`;
      const live = await tx.live.findUnique({ where: { id: liveId }, select: { scheduledAt: true, status: true, sellerId: true } });
      if (!live) throw new NotFoundException('Live no encontrado');
      if (enabled) await assertStoreVisible(tx, live.sellerId);
      if (live.status !== 'SCHEDULED') throw new BadRequestException('El live debe estar programado');
      if (enabled && !live.scheduledAt) throw new BadRequestException('El live aún no tiene fecha');
      if (enabled) await tx.liveReminder.createMany({ data: [{ liveId, userId }], skipDuplicates: true });
      else await tx.liveReminder.deleteMany({ where: { liveId, userId } });
      return live;
    });
    await this.redis?.deleteKey(`reco:signals:${userId}`);
    if (enabled) await this.queueReminder(liveId, live.scheduledAt);
    return { isReminded: enabled };
  }

  async queueReminder(liveId: string, scheduledAt: Date | null, reschedule = false) {
    const jobId = `remind-${liveId}`;
    if (reschedule) {
      const job = await this.queue.getJob(jobId);
      if (job && !(await job.isActive())) await job.remove().catch(() => undefined);
    }
    if (!scheduledAt) return;
    await this.queue.add('remind', { liveId }, {
      jobId, delay: Math.max(0, scheduledAt.getTime() - Date.now() - 10 * MINUTE), attempts: 3, removeOnComplete: true, removeOnFail: true,
    });
  }

  @Cron('15 * * * * *')
  async recoverDueNotifications() {
    const due = await this.prisma.live.findMany({
      where: { status: 'SCHEDULED', scheduledAt: { lte: new Date(Date.now() + 10 * MINUTE), gt: new Date(Date.now() - 120 * MINUTE) }, reminders: { some: { notifiedAt: null } } },
      select: { id: true, scheduledAt: true },
    });
    for (const live of due) await this.queueReminder(live.id, live.scheduledAt);
    const started = await this.prisma.live.findMany({ where: { status: 'LIVE', followersNotifiedAt: null, startedAt: { not: null } }, select: { id: true } });
    for (const live of started) await this.enqueueFollowers(live.id);
  }

  async notifyReminders(liveId: string, title: string) {
    const live = await this.prisma.live.findUnique({
      where: { id: liveId }, select: { title: true, reminders: { select: { userId: true } } },
    });
    if (live) await this.notifyAudience(live.reminders.map((r) => r.userId), liveId, title, live.title);
  }

  private async notifyAudience(users: string[], liveId: string, title: string, message: string) {
    await this.notifications.createBatch(users, title, message, linkTo(liveId));
  }

  @Process('remind')
  async sendReminder(job: Job<{ liveId: string }>) {
    const { liveId } = job.data;
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Live" WHERE "id" = ${liveId} FOR UPDATE`;
      const live = await tx.live.findUnique({ where: { id: liveId }, include: { seller: { select: { storeName: true } } } });
      if (live?.status !== 'SCHEDULED' || !live.scheduledAt) return null;
      const delay = live.scheduledAt.getTime() - Date.now() - 10 * MINUTE;
      if (delay > 0) return null;
      const rows = await tx.liveReminder.updateManyAndReturn({
        where: { liveId, notifiedAt: null }, data: { notifiedAt: new Date() }, select: { userId: true },
      });
      const users = rows.map(({ userId }) => userId);
      const title = `${live.seller.storeName} empieza en 10 min: ${live.title}`;
      await this.notifications.persistBatch(tx, users, title, live.title, linkTo(liveId));
      return { users, title, message: live.title };
    });
    if (result) await this.notifications.pushBatch(result.users, result.title, result.message, linkTo(liveId));
  }

  async enqueueFollowers(liveId: string) {
    await this.queue.add('notifyFollowers', { liveId }, {
      jobId: `followers-${liveId}`, attempts: 3, removeOnComplete: true, removeOnFail: true, backoff: { type: 'exponential', delay: 3000 },
    }).catch((error: unknown) => this.logger.error('No se pudo encolar el aviso del live', error));
  }

  @Process('notifyFollowers')
  async notifyFollowers(job: Job<{ liveId: string }>) {
    const { liveId } = job.data;
    const result = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.live.updateMany({
        where: { id: liveId, startedAt: { not: null }, followersNotifiedAt: null },
        data: { followersNotifiedAt: new Date() },
      });
      if (!claim.count) return null;
      const live = await tx.live.findUniqueOrThrow({
        where: { id: liveId }, include: { seller: { select: { userId: true, storeName: true } } },
      });
      const [followers, reminders] = await Promise.all([
        tx.$queryRaw<{userId:string}[]>`
          INSERT INTO "LiveFollowNotice" ("sellerId","userId","sentAt")
          SELECT "sellerId","userId",NOW() FROM "StoreFollow"
          WHERE "sellerId"=${live.sellerId} AND "notifyLives" AND "userId"<>${live.seller.userId}
          ORDER BY "userId"
          ON CONFLICT ("sellerId","userId") DO UPDATE SET "sentAt"=EXCLUDED."sentAt"
          WHERE "LiveFollowNotice"."sentAt" <= EXCLUDED."sentAt" - INTERVAL '6 hours'
          RETURNING "userId"`,
        tx.liveReminder.findMany({ where: { liveId }, select: { userId: true } }),
      ]);
      const users = [...new Set([...followers, ...reminders].map(({ userId }) => userId))].filter((id) => id !== live.seller.userId);
      const title = `${live.seller.storeName} está en vivo`;
      await this.notifications.persistBatch(tx, users, title, live.title, linkTo(liveId));
      return { users, title, message: live.title };
    });
    if (result) await this.notifications.pushBatch(result.users, result.title, result.message, linkTo(liveId));
  }
}

