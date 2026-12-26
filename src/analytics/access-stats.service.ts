import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { createHmac } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { BOLIVIA_TIMEZONE, viewDay } from './view-day.util';

const MAX_GUEST_KEYS = 50_000;
const CACHE_TTL_MS = 60_000;

interface DailyAccessRow {
  day: string;
  users: number | null;
  sellers: number | null;
  guests: number | null;
  newAccounts: number | null;
  trackingSince: string | null;
  last7Days: number;
  last30Days: number;
}

@Injectable()
export class AccessStatsService {
  private readonly logger = new Logger(AccessStatsService.name);
  private seenDay = 0;
  private seenUsers = new Set<string>();
  private seenGuests = new Set<string>();
  private readonly dailyCache = new Map<
    number,
    { day: string; expiresAt: number; result: Awaited<ReturnType<AccessStatsService['readDailyUsers']>> }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async recordUser(userId: string): Promise<void> {
    const day = this.beginDay();
    const seen = this.seenUsers;
    if (seen.has(userId)) return;
    seen.add(userId);

    try {
      await this.prisma.userAccessDaily.createMany({ data: { day, userId }, skipDuplicates: true });
    } catch {
      seen.delete(userId);
      this.logger.warn('No se pudo registrar un acceso diario de cuenta');
    }
  }

  async recordGuest(ip: string | undefined, userAgent = ''): Promise<void> {
    if (!ip) return;
    try {
      const day = this.beginDay();
      const visitorHash = createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET'))
        .update(`${day.toISOString().slice(0, 10)}|${ip}|${userAgent}`)
        .digest('hex')
        .slice(0, 32);
      const seen = this.seenGuests;
      if (seen.has(visitorHash)) return;

      // Al llegar al tope, la clave primaria sigue deduplicando los accesos nuevos.
      const remember = seen.size < MAX_GUEST_KEYS;
      if (remember) seen.add(visitorHash);
      try {
        await this.prisma.guestAccessDaily.createMany({ data: { day, visitorHash }, skipDuplicates: true });
      } catch (error) {
        if (remember) seen.delete(visitorHash);
        throw error;
      }
    } catch {
      this.logger.warn('No se pudo registrar un acceso diario de invitado');
    }
  }

  private beginDay(): Date {
    const day = viewDay();
    if (this.seenDay !== day.getTime()) {
      this.seenDay = day.getTime();
      this.seenUsers = new Set<string>();
      this.seenGuests = new Set<string>();
    }
    return day;
  }

  @Cron('0 0 * * *', { timeZone: BOLIVIA_TIMEZONE })
  async cleanOldAccess(): Promise<void> {
    const cutoff = viewDay();
    cutoff.setUTCDate(cutoff.getUTCDate() - 400);
    const where = { day: { lt: cutoff } };
    await this.prisma.$transaction([
      this.prisma.guestAccessDaily.deleteMany({ where }),
      this.prisma.userAccessDaily.deleteMany({ where }),
    ]);
  }

  async dailyUsers(days: number) {
    const today = viewDay().toISOString().slice(0, 10);
    const cached = this.dailyCache.get(days);
    if (cached?.day === today && cached.expiresAt > Date.now()) return cached.result;

    const result = await this.readDailyUsers(today, days);
    this.dailyCache.set(days, { day: today, expiresAt: Date.now() + CACHE_TTL_MS, result });
    return result;
  }

  private async readDailyUsers(today: string, days: number) {
    const rows = await this.prisma.$queryRaw<DailyAccessRow[]>(Prisma.sql`
      WITH bounds AS (
        SELECT ${today}::date AS today, ${days}::int AS days
      ), user_access AS (
        SELECT a."day", a."userId", 'SELLER' = ANY(u."roles") AS seller
        FROM "UserAccessDaily" a
        JOIN "User" u ON u."id" = a."userId"
        CROSS JOIN bounds b
        WHERE a."day" BETWEEN b.today - (GREATEST(b.days, 30) - 1) AND b.today
          AND ('ADMIN' = ANY(u."roles")) IS NOT TRUE
      ), user_daily AS (
        SELECT "day", COUNT(*)::int AS users, (COUNT(*) FILTER (WHERE seller))::int AS sellers
        FROM user_access
        GROUP BY "day"
      ), guest_daily AS (
        SELECT "day", COUNT(*)::int AS guests
        FROM "GuestAccessDaily"
        CROSS JOIN bounds b
        WHERE "day" BETWEEN b.today - (b.days - 1) AND b.today
        GROUP BY "day"
      ), new_accounts AS (
        SELECT ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/La_Paz')::date AS "day",
               COUNT(*)::int AS "newAccounts"
        FROM "User"
        CROSS JOIN bounds b
        WHERE "createdAt" >= ((b.today - (b.days - 1))::timestamp AT TIME ZONE 'America/La_Paz' AT TIME ZONE 'UTC')
          AND "createdAt" < ((b.today + 1)::timestamp AT TIME ZONE 'America/La_Paz' AT TIME ZONE 'UTC')
          AND ('ADMIN' = ANY("roles")) IS NOT TRUE
        GROUP BY 1
      ), totals AS (
        SELECT (COUNT(DISTINCT "userId") FILTER (WHERE "day" >= b.today - 6))::int AS "last7Days",
               (COUNT(DISTINCT "userId") FILTER (WHERE "day" >= b.today - 29))::int AS "last30Days"
        FROM user_access
        CROSS JOIN bounds b
      ), tracking AS (
        SELECT LEAST(
          (SELECT MIN(a."day") FROM "UserAccessDaily" a JOIN "User" u ON u."id" = a."userId"
           WHERE a."day" <= b.today AND ('ADMIN' = ANY(u."roles")) IS NOT TRUE),
          (SELECT MIN(g."day") FROM "GuestAccessDaily" g WHERE g."day" <= b.today)
        ) AS "firstDay"
        FROM bounds b
      )
      SELECT to_char(b.today - series.ago, 'YYYY-MM-DD') AS "day",
             u.users, u.sellers, g.guests, n."newAccounts",
             to_char(t."firstDay", 'YYYY-MM-DD') AS "trackingSince", totals.*
      FROM bounds b
      CROSS JOIN generate_series(b.days - 1, 0, -1) AS series(ago)
      CROSS JOIN tracking t
      CROSS JOIN totals
      LEFT JOIN user_daily u ON u."day" = b.today - series.ago
      LEFT JOIN guest_daily g ON g."day" = b.today - series.ago
      LEFT JOIN new_accounts n ON n."day" = b.today - series.ago
      ORDER BY series.ago DESC
    `);

    const trackingSince = rows[0]?.trackingSince ?? null;
    const series = rows.map(({ day, users, sellers, guests, newAccounts }) => {
      const tracked = trackingSince !== null && day >= trackingSince;
      return {
        day,
        users: tracked ? (users ?? 0) : null,
        buyers: tracked ? (users ?? 0) - (sellers ?? 0) : null,
        sellers: tracked ? (sellers ?? 0) : null,
        guests: tracked ? (guests ?? 0) : null,
        newAccounts: newAccounts ?? 0,
      };
    });
    const current = series.at(-1);
    return {
      timezone: BOLIVIA_TIMEZONE,
      trackingSince,
      summary: {
        today: current?.users ?? 0,
        yesterday: trackingSince === null ? 0 : (series.at(-2)?.users ?? null),
        last7Days: rows[0]?.last7Days ?? 0,
        last30Days: rows[0]?.last30Days ?? 0,
        todayBuyers: current?.buyers ?? 0,
        todaySellers: current?.sellers ?? 0,
        todayGuests: current?.guests ?? 0,
        todayNewAccounts: current?.newAccounts ?? 0,
      },
      days: series,
    };
  }
}
