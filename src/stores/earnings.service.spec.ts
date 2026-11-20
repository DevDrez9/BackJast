import { Test } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EarningsService, EARNING_STATUSES } from './earnings.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Ingresos y ganancia real de la tienda: neto (tras comisión) − valor de
 * compra copiado en cada venta. Solo ventas pagadas, por fecha de pago.
 */
describe('EarningsService (ingresos y ganancia real)', () => {
  let service: EarningsService;
  let prisma: any;

  const D = (v: string | number) => new Prisma.Decimal(v);
  const order = (over: any = {}) => ({
    id: over.id ?? 'o',
    quantity: 1,
    totalAmount: D(100),
    commissionPercentage: D(5),
    costAmount: D(60),
    paymentStatus: 'RELEASED_TO_SELLER',
    createdAt: new Date('2026-10-05T15:00:00Z'),
    product: { id: 'p1', title: 'Polera', imageUrls: ['img1'] },
    paymentIntent: { paidAt: new Date('2026-10-05T15:00:00Z') },
    ...over,
  });

  beforeEach(async () => {
    prisma = {
      sellerProfile: {
        findUnique: jest.fn().mockResolvedValue({
          id: 's1',
          deletedAt: null,
          // Plan con el beneficio "reporte de ganancias"
          plan: { id: 'p', code: 'P', name: 'P', hasEarningsReport: true, salesLimitPerPeriod: null, activeProductsLimit: null, options: [{ billingPeriod: 'NONE', isActive: true, commissionPercentage: D(10) }] },
        }),
      },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      orderTicket: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const module = await Test.createTestingModule({
      providers: [EarningsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get(EarningsService);
  });

  it('solo el dueño (un encargado o un usuario sin tienda no tiene SellerProfile)', async () => {
    prisma.sellerProfile.findUnique.mockResolvedValue(null);
    await expect(service.getEarnings('staffUser')).rejects.toThrow(ForbiddenException);
    expect(prisma.orderTicket.findMany).not.toHaveBeenCalled();
  });

  it('beneficio de suscripción: sin el reporte de ganancias en el plan responde 403 y no lee ventas', async () => {
    prisma.sellerProfile.findUnique.mockResolvedValue({ id: 's1', deletedAt: null, plan: { hasEarningsReport: false } });
    await expect(service.getEarnings('ownerUser')).rejects.toThrow('El reporte de ganancias es un beneficio de suscripción');
    expect(prisma.orderTicket.findMany).not.toHaveBeenCalled();
  });

  it('cuenta solo ventas pagadas y no reembolsadas de la tienda, por fecha de pago, y pide el costo', async () => {
    await service.getEarnings('ownerUser', { from: '2026-10-01', to: '2026-10-31' });
    const args = prisma.orderTicket.findMany.mock.calls[0][0];
    expect(args.where.product).toEqual({ sellerId: 's1' });
    expect(args.where.paymentStatus).toEqual({ in: EARNING_STATUSES });
    expect(EARNING_STATUSES).not.toContain('REFUNDED');
    expect(EARNING_STATUSES).not.toContain('AWAITING_QR');
    // Días en hora de Bolivia (UTC-4)
    expect(args.where.paymentIntent.paidAt.gte.toISOString()).toBe('2026-10-01T04:00:00.000Z');
    expect(args.where.paymentIntent.paidAt.lte.toISOString()).toBe('2026-11-01T03:59:59.999Z');
    expect(args.select.costAmount).toBe(true);
  });

  it('ganancia real = neto (tras la comisión congelada) − inversión', async () => {
    prisma.orderTicket.findMany.mockResolvedValue([
      // 200 − 5 % = 190 neto; costo 120 → ganancia 70
      order({ id: 'o1', quantity: 2, totalAmount: D(200), costAmount: D(120) }),
      // comisión null (orden antigua) → usa la del plan actual (10 %): 100 − 10 = 90; costo 50 → 40
      order({ id: 'o2', commissionPercentage: null, costAmount: D(50), paymentStatus: 'HELD_IN_ESCROW' }),
    ]);
    const res: any = await service.getEarnings('ownerUser');
    const t = res.totals;
    expect(t.orders).toBe(2);
    expect(t.units).toBe(3);
    expect(t.grossSales.toString()).toBe('300');
    expect(t.netAmount.toString()).toBe('280');
    expect(t.commission.toString()).toBe('20');
    expect(t.costAmount.toString()).toBe('170');
    expect(t.profit.toString()).toBe('110');
    expect(t.marginPercent.toString()).toBe('39.29'); // 110 / 280
    expect(t.ordersWithoutCost).toBe(0);
  });

  it('las ventas sin valor de compra no inventan ganancia: se informan aparte', async () => {
    prisma.orderTicket.findMany.mockResolvedValue([
      order({ id: 'o1', totalAmount: D(100), costAmount: D(60) }), // neto 95 → ganancia 35
      order({ id: 'o2', totalAmount: D(200), costAmount: null }), // neto 190, sin costo
    ]);
    const { totals }: any = await service.getEarnings('ownerUser');
    expect(totals.netAmount.toString()).toBe('285');
    expect(totals.profit.toString()).toBe('35');
    expect(totals.marginPercent.toString()).toBe('36.84'); // 35 / 95 (solo ventas con costo)
    expect(totals.ordersWithoutCost).toBe(1);
    expect(totals.netWithoutCost.toString()).toBe('190');
  });

  it('sin ninguna venta con costo: profit y margen en null', async () => {
    prisma.orderTicket.findMany.mockResolvedValue([order({ costAmount: null })]);
    const { totals }: any = await service.getEarnings('ownerUser');
    expect(totals.profit).toBeNull();
    expect(totals.marginPercent).toBeNull();
  });

  it('una venta a pérdida da ganancia negativa', async () => {
    prisma.orderTicket.findMany.mockResolvedValue([order({ totalAmount: D(100), costAmount: D(99) })]);
    const { totals }: any = await service.getEarnings('ownerUser');
    expect(totals.profit.toString()).toBe('-4'); // 95 − 99
  });

  it('separa lo liberado, lo retenido en escrow y lo que está en disputa', async () => {
    prisma.orderTicket.findMany.mockResolvedValue([
      order({ id: 'a', paymentStatus: 'RELEASED_TO_SELLER' }),
      order({ id: 'b', paymentStatus: 'HELD_IN_ESCROW' }),
      order({ id: 'c', paymentStatus: 'PROCESSING_PAYOUT' }),
      order({ id: 'd', paymentStatus: 'DISPUTED' }),
    ]);
    const { byStatus }: any = await service.getEarnings('ownerUser');
    expect(byStatus.released.orders).toBe(1);
    expect(byStatus.held.orders).toBe(2);
    expect(byStatus.disputed.orders).toBe(1);
    expect(byStatus.held.netAmount.toString()).toBe('190');
  });

  it('serie por día y por mes en hora de Bolivia (por fecha de pago)', async () => {
    prisma.orderTicket.findMany.mockResolvedValue([
      // 2026-10-06 02:00 UTC = 2026-10-05 22:00 en Bolivia
      order({ id: 'a', paymentIntent: { paidAt: new Date('2026-10-06T02:00:00Z') } }),
      order({ id: 'b', paymentIntent: { paidAt: new Date('2026-10-05T12:00:00Z') } }),
      order({ id: 'c', paymentIntent: { paidAt: new Date('2026-09-30T12:00:00Z') } }),
    ]);
    const byDay: any = await service.getEarnings('ownerUser', { from: '2026-09-01', to: '2026-10-31' });
    expect(byDay.series.map((s: any) => [s.period, s.orders])).toEqual([
      ['2026-09-30', 1],
      ['2026-10-05', 2],
    ]);
    const byMonth: any = await service.getEarnings('ownerUser', { from: '2026-09-01', to: '2026-10-31', groupBy: 'month' });
    expect(byMonth.series.map((s: any) => [s.period, s.orders, s.profit.toString()])).toEqual([
      ['2026-09', 1, '35'],
      ['2026-10', 2, '70'],
    ]);
  });

  it('top de productos por ganancia (los sin costo al final)', async () => {
    prisma.orderTicket.findMany.mockResolvedValue([
      order({ id: 'a', product: { id: 'p1', title: 'Polera', imageUrls: [] }, costAmount: D(80) }), // 15
      order({ id: 'b', product: { id: 'p2', title: 'Jean', imageUrls: ['j'] }, costAmount: D(20) }), // 75
      order({ id: 'c', product: { id: 'p3', title: 'Gorra', imageUrls: [] }, totalAmount: D(500), costAmount: null }),
      order({ id: 'd', product: { id: 'p2', title: 'Jean', imageUrls: ['j'] }, costAmount: D(20) }), // +75
    ]);
    const { topProducts }: any = await service.getEarnings('ownerUser');
    expect(topProducts.map((p: any) => p.id)).toEqual(['p2', 'p1', 'p3']);
    expect(topProducts[0]).toEqual(expect.objectContaining({ title: 'Jean', imageUrl: 'j', orders: 2 }));
    expect(topProducts[0].profit.toString()).toBe('150');
    expect(topProducts[2].profit).toBeNull();
  });

  it('valida el rango de fechas', async () => {
    await expect(service.getEarnings('ownerUser', { from: '2026-10-31', to: '2026-10-01' })).rejects.toThrow('Rango de fechas inválido');
    await expect(service.getEarnings('ownerUser', { from: '2024-01-01', to: '2026-10-01' })).rejects.toThrow('El rango máximo es de 366 días');
  });
});
