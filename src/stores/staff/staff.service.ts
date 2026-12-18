import { assertStoreActive } from '../../plans/store-availability';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { Prisma, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeHub } from '../../common/realtime/realtime-hub.service';
import { CreateStaffDto, StaffMetricsQueryDto, UpdateStaffDto } from './staff.dto';
import { displayNameFromEmail, normalizeDisplayName, resolveDisplayName } from '../../users/display-name.util';

/** Máximo de encargados ACTIVOS por tienda. */
export const MAX_STORE_STAFF = Number(process.env.MAX_STORE_STAFF) || 4;
export const MSG_STAFF_LIMIT = `Tu tienda ya tiene ${MAX_STORE_STAFF} encargados activos (máximo permitido)`;

const STAFF_SELECT = {
  id: true,
  sellerId: true,
  userId: true,
  isActive: true,
  canPrepareOrders: true,
  createdAt: true,
  user: { select: { id: true, email: true, displayName: true, phone: true, profilePictureUrl: true, status: true } },
} satisfies Prisma.StoreStaffSelect;

type StaffRow = Prisma.StoreStaffGetPayload<{ select: typeof STAFF_SELECT }>;
function staffDto(s: StaffRow) {
  if (!s?.user) return s;
  return { ...s, user: { ...s.user, displayName: resolveDisplayName(s.user) } };
}

const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * Encargados de tienda (rol STORE_MANAGER): atienden el chat de la tienda y,
 * si se les permite, preparan pedidos. Cada respuesta queda contabilizada por
 * encargado y por hora (StaffResponseStat) para medir su trabajo.
 */
@Injectable()
export class StaffService {
  private readonly logger = new Logger(StaffService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(CACHE_MANAGER) private readonly cache?: Cache,
    @Optional() private readonly realtime?: RealtimeHub,
  ) {}

  private async invalidateSession(userId: string) {
    try {
      await this.cache?.del(`user_session_${userId}`);
    } catch {
      this.logger.warn(`No se pudo invalidar la sesión cacheada de ${userId}`);
    }
  }

  /** Solo el dueño gestiona encargados y ve las métricas de todos. */
  private async ownerStore(userId: string) {
    const seller = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!seller || seller.deletedAt) throw new ForbiddenException('Solo el dueño de la tienda puede gestionar encargados');
    return seller;
  }

  list(userId: string) {
    return this.ownerStore(userId).then((seller) =>
      this.prisma.storeStaff
        .findMany({ where: { sellerId: seller.id }, orderBy: { createdAt: 'asc' }, select: STAFF_SELECT })
        .then((rows) => rows.map(staffDto)),
    );
  }

  /**
   * Alta de encargado: crea la cuenta (rol STORE_MANAGER) o vincula una
   * existente por correo. El límite de 4 activos se valida dentro de una
   * transacción serializable para que dos altas simultáneas no lo superen.
   */
  async create(ownerUserId: string, dto: CreateStaffDto) {
    const seller = await this.ownerStore(ownerUserId);
    const email = dto.email.trim().toLowerCase();

    const include = { sellerProfile: true, staffMembership: true } as const;
    const existing = await this.prisma.user.findUnique({ where: { email }, include }) ?? await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include,
    });
    if (existing) {
      if (existing.id === ownerUserId) throw new BadRequestException('No puedes agregarte como encargado de tu propia tienda');
      if (existing.deletedAt || existing.status !== 'ACTIVE') throw new BadRequestException('La cuenta con ese correo no está activa');
      if (existing.sellerProfile && !existing.sellerProfile.deletedAt) throw new BadRequestException('Ese usuario ya tiene su propia tienda');
      if (existing.staffMembership) {
        throw new ConflictException(
          existing.staffMembership.sellerId === seller.id ? 'Ese usuario ya es encargado de tu tienda' : 'Ese usuario ya es encargado de otra tienda',
        );
      }
    } else if (!dto.phone || !dto.password) {
      throw new BadRequestException('Para una cuenta nueva indica celular y contraseña inicial');
    }

    const passwordHash = existing ? null : await bcrypt.hash(dto.password!, await bcrypt.genSalt());

    try {
      const staff = await this.prisma.$transaction(async (tx) => {
        const active = await tx.storeStaff.count({ where: { sellerId: seller.id, isActive: true } });
        if (active >= MAX_STORE_STAFF) throw new BadRequestException(MSG_STAFF_LIMIT);

        let userId: string;
        if (existing) {
          userId = existing.id;
          if (!existing.roles.includes(Role.STORE_MANAGER)) {
            await tx.user.update({ where: { id: userId }, data: { roles: { push: Role.STORE_MANAGER } } });
          }
        } else {
          const user = await tx.user.create({
            data: {
              email,
              displayName: normalizeDisplayName(dto.displayName) ?? displayNameFromEmail(email),
              phone: dto.phone!,
              passwordHash: passwordHash!,
              roles: [Role.STORE_MANAGER],
            },
          });
          userId = user.id;
        }
        return tx.storeStaff.create({
          data: { sellerId: seller.id, userId, canPrepareOrders: dto.canPrepareOrders ?? false },
          select: STAFF_SELECT,
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

      await this.invalidateSession(staff.userId);
      return staffDto(staff);
    } catch (error: any) {
      if (error.code === 'P2002') throw new ConflictException('El correo o celular ya están registrados');
      throw error;
    }
  }

  async update(ownerUserId: string, staffId: string, dto: UpdateStaffDto) {
    const seller = await this.ownerStore(ownerUserId);
    const staff = await this.prisma.storeStaff.findUnique({ where: { id: staffId } });
    if (!staff || staff.sellerId !== seller.id) throw new NotFoundException('Encargado no encontrado');

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.isActive && !staff.isActive) {
        const active = await tx.storeStaff.count({ where: { sellerId: seller.id, isActive: true } });
        if (active >= MAX_STORE_STAFF) throw new BadRequestException(MSG_STAFF_LIMIT);
      }
      return tx.storeStaff.update({ where: { id: staffId }, data: dto, select: STAFF_SELECT });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    await this.invalidateSession(staff.userId);
    // Desactivado: deja de recibir en vivo los mensajes de la tienda
    if (dto.isActive === false && staff.isActive) this.realtime?.disconnectUser(staff.userId);
    return staffDto(updated);
  }

  /** Quita al encargado: pierde el acceso y libera el cupo. Sus métricas se conservan. */
  async remove(ownerUserId: string, staffId: string) {
    const seller = await this.ownerStore(ownerUserId);
    const staff = await this.prisma.storeStaff.findUnique({ where: { id: staffId } });
    if (!staff || staff.sellerId !== seller.id) throw new NotFoundException('Encargado no encontrado');
    await this.prisma.$transaction([
      this.prisma.storeStaff.delete({ where: { id: staffId } }),
      this.prisma.chatSession.updateMany({ where: { sellerId: seller.id, assignedStaffId: staff.userId }, data: { assignedStaffId: null } }),
    ]);
    const user = await this.prisma.user.findUnique({ where: { id: staff.userId } });
    if (user?.roles.includes(Role.STORE_MANAGER)) {
      await this.prisma.user.update({ where: { id: user.id }, data: { roles: user.roles.filter((r) => r !== Role.STORE_MANAGER) } });
    }
    await this.invalidateSession(staff.userId);
    // Cierra sus sockets: sin esto seguía en la sala de la tienda recibiendo
    // los mensajes de los compradores hasta reconectarse.
    this.realtime?.disconnectUser(staff.userId);
    return { message: 'Encargado eliminado' };
  }

  // ------------------------------------------------------------------ métricas

  /** Métricas de todos los encargados (y del dueño) de la tienda. */
  async metrics(ownerUserId: string, query: StaffMetricsQueryDto) {
    const seller = await this.ownerStore(ownerUserId);
    return this.buildMetrics(seller.id, query, query.staffUserId);
  }

  /** Métricas propias del encargado. */
  async myMetrics(staffUserId: string, query: StaffMetricsQueryDto) {
    const staff = await this.prisma.storeStaff.findUnique({ where: { userId: staffUserId } });
    if (!staff || !staff.isActive) throw new ForbiddenException('No eres encargado activo de una tienda');
    return this.buildMetrics(staff.sellerId, query, staffUserId);
  }

  private async buildMetrics(sellerId: string, query: StaffMetricsQueryDto, staffUserId?: string) {
    await assertStoreActive(this.prisma, sellerId);
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from ? new Date(query.from) : new Date(to.getTime() - 24 * 60 * 60 * 1000);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || from > to) throw new BadRequestException('Rango de fechas inválido');
    if (to.getTime() - from.getTime() > 92 * 24 * 60 * 60 * 1000) throw new BadRequestException('El rango máximo es de 92 días');
    const granularity = query.granularity ?? 'hour';

    const rows = await this.prisma.staffResponseStat.findMany({
      where: { sellerId, hourBucket: { gte: from, lte: to }, ...(staffUserId ? { staffUserId } : {}) },
      orderBy: { hourBucket: 'asc' },
      include: { staffUser: { select: { id: true, email: true, displayName: true } } },
    });

    const owner = await this.prisma.sellerProfile.findUnique({ where: { id: sellerId }, select: { userId: true } });

    type Bucket = { bucket: string; replies: number; answeredChats: number; totalResponseSec: number };
    const byStaff = new Map<string, { staffUserId: string; email: string; displayName: string; role: 'OWNER' | 'STAFF'; buckets: Map<string, Bucket> }>();

    for (const r of rows) {
      const key = granularity === 'day' ? dayFormatter.format(r.hourBucket) : r.hourBucket.toISOString();
      const entry =
        byStaff.get(r.staffUserId) ??
        {
          staffUserId: r.staffUserId,
          email: r.staffUser.email,
          displayName: resolveDisplayName(r.staffUser),
          role: r.staffUserId === owner?.userId ? ('OWNER' as const) : ('STAFF' as const),
          buckets: new Map(),
        };
      const b = entry.buckets.get(key) ?? { bucket: key, replies: 0, answeredChats: 0, totalResponseSec: 0 };
      b.replies += r.replies;
      b.answeredChats += r.answeredChats;
      b.totalResponseSec += r.totalResponseSec;
      entry.buckets.set(key, b);
      byStaff.set(r.staffUserId, entry);
    }

    // Horas con actividad por encargado (para "mensajes por hora")
    const activeHours = new Map<string, number>();
    for (const r of rows) activeHours.set(r.staffUserId, (activeHours.get(r.staffUserId) ?? 0) + 1);

    const staff = [...byStaff.values()].map((s) => {
      const series = [...s.buckets.values()].map((b) => ({
        bucket: b.bucket,
        replies: b.replies,
        answeredChats: b.answeredChats,
        avgResponseSec: b.answeredChats ? Math.round(b.totalResponseSec / b.answeredChats) : null,
      }));
      const replies = series.reduce((a, b) => a + b.replies, 0);
      const answeredChats = series.reduce((a, b) => a + b.answeredChats, 0);
      const totalSec = [...s.buckets.values()].reduce((a, b) => a + b.totalResponseSec, 0);
      const hours = activeHours.get(s.staffUserId) ?? 0;
      return {
        staffUserId: s.staffUserId,
        email: s.email,
        displayName: s.displayName,
        role: s.role,
        totals: {
          replies,
          answeredChats,
          avgResponseSec: answeredChats ? Math.round(totalSec / answeredChats) : null,
          activeHours: hours,
          repliesPerActiveHour: hours ? Math.round((replies / hours) * 10) / 10 : 0,
          maxRepliesInAnHour: rows.filter((r) => r.staffUserId === s.staffUserId).reduce((m, r) => Math.max(m, r.replies), 0),
        },
        series,
      };
    });

    staff.sort((a, b) => b.totals.replies - a.totals.replies);
    return { from, to, granularity, timezone: granularity === 'day' ? 'America/La_Paz' : 'UTC', items: staff };
  }
}
