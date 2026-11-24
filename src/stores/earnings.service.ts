import { assertStoreActive } from '../plans/store-availability';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { PLAN_BENEFIT_SELECT, assertEarningsReport } from '../plans/plan-benefits.util';
import { PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { marginPercent, netOf } from '../common/utils/earnings.util';
import { EarningsQueryDto } from './dto/earnings-query.dto';

/** Ventas que cuentan como ingreso: pagadas y no reembolsadas. */
export const EARNING_STATUSES: PaymentStatus[] = [
  PaymentStatus.HELD_IN_ESCROW,
  PaymentStatus.PROCESSING_PAYOUT,
  PaymentStatus.RELEASED_TO_SELLER,
  PaymentStatus.DISPUTED,
];
export const MAX_EARNINGS_RANGE_DAYS = 366;
export const MSG_EARNINGS_OWNER_ONLY = 'Solo el dueño de la tienda puede ver los ingresos y la ganancia';

const BO_OFFSET = '-04:00'; // Bolivia no tiene horario de verano
const DAY_MS = 24 * 60 * 60 * 1000;
const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' });
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const D = (v: Prisma.Decimal.Value = 0) => new Prisma.Decimal(v);
const r2 = (v: Prisma.Decimal) => v.toDecimalPlaces(2);

/** Acumulador de montos de un grupo (total, un período, un producto). */
class Bucket {
  orders = 0;
  units = 0;
  grossSales = D();
  netAmount = D();
  // Solo de las ventas con valor de compra cargado
  ordersWithCost = 0;
  netWithCost = D();
  costAmount = D();

  add(o: { quantity: number; gross: Prisma.Decimal; net: Prisma.Decimal; cost: Prisma.Decimal | null }) {
    this.orders += 1;
    this.units += o.quantity;
    this.grossSales = this.grossSales.add(o.gross);
    this.netAmount = this.netAmount.add(o.net);
    if (o.cost != null) {
      this.ordersWithCost += 1;
      this.netWithCost = this.netWithCost.add(o.net);
      this.costAmount = this.costAmount.add(o.cost);
    }
  }

  toJSON() {
    const profit = this.ordersWithCost > 0 ? r2(this.netWithCost.sub(this.costAmount)) : null;
    return {
      orders: this.orders,
      units: this.units,
      grossSales: r2(this.grossSales),
      commission: r2(this.grossSales.sub(this.netAmount)),
      netAmount: r2(this.netAmount),
      costAmount: r2(this.costAmount),
      profit,
      marginPercent: marginPercent(profit, this.netWithCost),
      ordersWithoutCost: this.orders - this.ordersWithCost,
      netWithoutCost: r2(this.netAmount.sub(this.netWithCost)),
    };
  }
}

/**
 * Ingresos y ganancia real de la tienda (solo el dueño):
 * - Ingreso neto = total de los productos − comisión del plan (congelada en la orden).
 * - Inversión = valor de compra copiado del producto al vender (OrderTicket.costAmount).
 * - Ganancia = neto − inversión, SOLO sobre las ventas con costo cargado; las
 *   que no lo tienen se informan aparte (`ordersWithoutCost`, `netWithoutCost`).
 * El delivery no es ingreso de la tienda (lo cobra la plataforma).
 */
@Injectable()
export class EarningsService {
  constructor(private readonly prisma: PrismaService) {}

  private parseRange(query: EarningsQueryDto) {
    const to = query.to ? new Date(DATE_ONLY.test(query.to) ? `${query.to}T23:59:59.999${BO_OFFSET}` : query.to) : new Date();
    const from = query.from
      ? new Date(DATE_ONLY.test(query.from) ? `${query.from}T00:00:00.000${BO_OFFSET}` : query.from)
      : new Date(to.getTime() - 30 * DAY_MS);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || from > to) throw new BadRequestException('Rango de fechas inválido');
    if (to.getTime() - from.getTime() > MAX_EARNINGS_RANGE_DAYS * DAY_MS) {
      throw new BadRequestException(`El rango máximo es de ${MAX_EARNINGS_RANGE_DAYS} días`);
    }
    return { from, to };
  }

  async getEarnings(userId: string, query: EarningsQueryDto = {}) {
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, deletedAt: true, plan: { select: PLAN_BENEFIT_SELECT } },
    });
    if (!seller || seller.deletedAt) throw new ForbiddenException(MSG_EARNINGS_OWNER_ONLY);
    const terms = await assertStoreActive(this.prisma, seller.id);
    // Beneficio de suscripción: solo los planes con reporte de ganancias
    assertEarningsReport(seller.plan);

    const { from, to } = this.parseRange(query);
    const groupBy = query.groupBy ?? 'day';

    const orders = await this.prisma.orderTicket.findMany({
      where: {
        product: { sellerId: seller.id },
        deletedAt: null,
        paymentStatus: { in: EARNING_STATUSES },
        paymentIntent: { paidAt: { gte: from, lte: to } },
      },
      select: {
        id: true,
        quantity: true,
        totalAmount: true,
        commissionPercentage: true,
        costAmount: true,
        paymentStatus: true,
        createdAt: true,
        product: { select: { id: true, title: true, imageUrls: true } },
        paymentIntent: { select: { paidAt: true } },
      },
    });

    // Órdenes viejas sin snapshot de comisión: se usa la comisión vigente de la tienda
    const currentCommission = terms.commissionPercentage;
    const total = new Bucket();
    const byStatus = { released: new Bucket(), held: new Bucket(), disputed: new Bucket() };
    const series = new Map<string, Bucket>();
    const products = new Map<string, { product: { id: string; title: string; imageUrl: string | null }; bucket: Bucket }>();

    for (const o of orders) {
      const gross = D(o.totalAmount);
      const net = netOf(gross, o.commissionPercentage ?? currentCommission);
      const line = { quantity: o.quantity, gross, net, cost: o.costAmount == null ? null : D(o.costAmount) };
      total.add(line);

      const status =
        o.paymentStatus === PaymentStatus.RELEASED_TO_SELLER ? 'released' : o.paymentStatus === PaymentStatus.DISPUTED ? 'disputed' : 'held';
      byStatus[status].add(line);

      const day = dayFormatter.format(o.paymentIntent?.paidAt ?? o.createdAt);
      const period = groupBy === 'month' ? day.slice(0, 7) : day;
      if (!series.has(period)) series.set(period, new Bucket());
      series.get(period)!.add(line);

      let p = products.get(o.product.id);
      if (!p) {
        p = { product: { id: o.product.id, title: o.product.title, imageUrl: o.product.imageUrls?.[0] ?? null }, bucket: new Bucket() };
        products.set(o.product.id, p);
      }
      p.bucket.add(line);
    }

    const topProducts = [...products.values()]
      .map((p) => ({ ...p.product, ...p.bucket.toJSON() }))
      // Primero por ganancia (los que no tienen costo al final), luego por ingreso neto
      .sort((a, b) => {
        if (a.profit == null && b.profit != null) return 1;
        if (a.profit != null && b.profit == null) return -1;
        if (a.profit != null && b.profit != null && !a.profit.eq(b.profit)) return b.profit.cmp(a.profit);
        return b.netAmount.cmp(a.netAmount);
      })
      .slice(0, 10);

    return {
      from,
      to,
      groupBy,
      timezone: 'America/La_Paz',
      currency: 'BOB',
      totals: total.toJSON(),
      byStatus: {
        released: byStatus.released.toJSON(),
        held: byStatus.held.toJSON(),
        disputed: byStatus.disputed.toJSON(),
      },
      series: [...series.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, b]) => ({ period, ...b.toJSON() })),
      topProducts,
    };
  }
}
