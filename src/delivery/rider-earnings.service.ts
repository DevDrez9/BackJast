import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { CustodyEventType, DeliveryStatus, DeliveryType, Prisma, RunType, StopStatus, StopType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RiderEarningsQueryDto } from './dto/delivery-actions.dto';

const BO_OFFSET = '-04:00'; // Bolivia no tiene horario de verano
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 366;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Lunes (YYYY-MM-DD) de la semana de un día YYYY-MM-DD. */
export function weekStartOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // lunes = 0
  return new Date(d.getTime() - dow * DAY_MS).toISOString().slice(0, 10);
}

class Bucket {
  shipments = new Set<string>();
  pickups = 0;
  dropoffs = 0;
  pickupStops = 0;
  priorityDeliveries = 0;
  fees = new Prisma.Decimal(0);
  priorityFees = new Prisma.Decimal(0);
  failed = 0;

  toJSON() {
    return {
      deliveries: this.shipments.size,
      pickups: this.pickups,
      dropoffs: this.dropoffs,
      pickupStops: this.pickupStops,
      priorityDeliveries: this.priorityDeliveries,
      fees: this.fees.toDecimalPlaces(2),
      priorityFees: this.priorityFees.toDecimalPlaces(2),
      failed: this.failed,
    };
  }
}

/**
 * Actividad y "ganancias" del repartidor en un rango, con la misma regla que
 * el reporte del admin (GET /admin/delivery/report): envíos ENTREGADOS en los
 * que participó (recojo y/o entrega) y lo cobrado por delivery en esos envíos.
 *
 * El pago al repartidor se hace FUERA de la app (lo acuerda con la
 * plataforma): `fees` es la referencia de lo cobrado al comprador por el
 * delivery de sus envíos, no un saldo ni una liquidación. Por eso no hay
 * `pendingSettlement` / `settled`.
 */
@Injectable()
export class RiderEarningsService {
  constructor(private readonly prisma: PrismaService) {}

  private parseRange(query: RiderEarningsQueryDto) {
    const to = query.to ? new Date(DATE_ONLY.test(query.to) ? `${query.to}T23:59:59.999${BO_OFFSET}` : query.to) : new Date();
    const from = query.from
      ? new Date(DATE_ONLY.test(query.from) ? `${query.from}T00:00:00.000${BO_OFFSET}` : query.from)
      : new Date(to.getTime() - 30 * DAY_MS);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || from > to) throw new BadRequestException('Rango de fechas inválido');
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) {
      throw new BadRequestException(`El rango máximo es de ${MAX_RANGE_DAYS} días`);
    }
    return { from, to };
  }

  async getMyEarnings(userId: string, query: RiderEarningsQueryDto = {}) {
    const profile = await this.prisma.deliveryProfile.findUnique({ where: { userId }, select: { id: true, deletedAt: true, riderType: true } });
    if (!profile || profile.deletedAt) throw new ForbiddenException('No eres repartidor');
    const { from, to } = this.parseRange(query);
    const groupBy = query.groupBy ?? 'day';
    const me = profile.id;

    const [shipments, failures, pickupStops] = await Promise.all([
      this.prisma.shipment.findMany({
        where: {
          status: DeliveryStatus.DELIVERED,
          deliveredAt: { gte: from, lte: to },
          OR: [{ pickupDeliveryId: me }, { dropoffDeliveryId: me }],
        },
        select: {
          id: true,
          deliveredAt: true,
          deliveryType: true,
          deliveryFee: true,
          intercityFee: true,
          pickupDeliveryId: true,
          dropoffDeliveryId: true,
        },
      }),
      // Entregas fallidas que registró él mismo
      this.prisma.custodyEvent.findMany({
        where: { type: CustodyEventType.DELIVERY_FAILED, actorUserId: userId, createdAt: { gte: from, lte: to } },
        select: { createdAt: true, shipmentId: true },
      }),
      // Recojos en tiendas hechos en rutas estándar (el envío sigue al depósito)
      this.prisma.runStop.findMany({
        where: {
          type: StopType.STORE_PICKUP,
          status: StopStatus.DONE,
          completedAt: { gte: from, lte: to },
          run: { riderId: me, type: RunType.PICKUP },
        },
        select: { completedAt: true },
      }),
    ]);

    const totals = new Bucket();
    const series = new Map<string, Bucket>();
    const bucketOf = (date: Date) => {
      const day = dayFormatter.format(date);
      const key = groupBy === 'week' ? weekStartOf(day) : day;
      if (!series.has(key)) series.set(key, new Bucket());
      return series.get(key)!;
    };

    for (const s of shipments) {
      const b = bucketOf(s.deliveredAt!);
      for (const bucket of [totals, b]) {
        bucket.shipments.add(s.id);
        if (s.pickupDeliveryId === me) bucket.pickups += 1;
        if (s.dropoffDeliveryId === me) bucket.dropoffs += 1;
        const fee = new Prisma.Decimal(s.deliveryFee).add(s.intercityFee);
        bucket.fees = bucket.fees.add(fee);
        if (s.deliveryType === DeliveryType.PRIORITY) {
          bucket.priorityDeliveries += 1;
          bucket.priorityFees = bucket.priorityFees.add(s.deliveryFee);
        }
      }
    }
    const failedShipments = new Set<string>();
    for (const f of failures) {
      // Un envío reintentado y vuelto a fallar cuenta una vez por día/semana
      const key = `${f.shipmentId}:${groupBy === 'week' ? weekStartOf(dayFormatter.format(f.createdAt)) : dayFormatter.format(f.createdAt)}`;
      if (failedShipments.has(key)) continue;
      failedShipments.add(key);
      bucketOf(f.createdAt).failed += 1;
      totals.failed += 1;
    }
    for (const p of pickupStops) {
      bucketOf(p.completedAt!).pickupStops += 1;
      totals.pickupStops += 1;
    }

    return {
      from,
      to,
      groupBy,
      timezone: 'America/La_Paz',
      currency: 'BOB',
      riderType: profile.riderType,
      paidOutsideApp: true,
      ...totals.toJSON(),
      items: [...series.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, b]) => ({ period, ...b.toJSON() })),
    };
  }
}
