import { Prisma } from '@prisma/client';
import { pickTerms, resolveSellerTerms } from './commission.util';
import { addMonths, monthlyEquivalent, periodEnd } from './period.util';

const D = (v: number | string) => new Prisma.Decimal(v);
const plan = (id: string, none: number | null, extra: any = {}) => ({
  id,
  code: id.toUpperCase(),
  name: id,
  salesLimitPerPeriod: 10,
  activeProductsLimit: 20,
  options: none === null ? [{ billingPeriod: 'MONTHLY', isActive: true, commissionPercentage: D(6) }] : [{ billingPeriod: 'NONE', isActive: true, commissionPercentage: D(none) }],
  ...extra,
});
const sub = (status: string, commission: number, p = plan('pro', null, { salesLimitPerPeriod: null })) => ({
  id: 'sub1',
  status,
  billingPeriod: 'ANNUAL',
  commissionSnapshot: D(commission),
  currentPeriodEnd: new Date(Date.now() + 86_400_000),
  plan: p,
});

/** Regla de la comisión de cada venta (plan + suscripción). */
describe('pickTerms (comisión y límites vigentes)', () => {
  it('sin suscripción: comisión alta de la opción NONE (solo comisión)', () => {
    const t = pickTerms(plan('particular', 12) as any, null, null);
    expect(t.commissionPercentage.toString()).toBe('12');
    expect(t.billingPeriod).toBe('NONE');
    expect(t.subscriptionId).toBeNull();
  });

  it('suscripción ACTIVA: la comisión congelada al pagar (aunque el admin cambie la opción)', () => {
    const t = pickTerms(plan('particular', 12) as any, sub('ACTIVE', 3) as any, null);
    expect(t.commissionPercentage.toString()).toBe('3');
    expect(t.planCode).toBe('PRO');
    expect(t.salesLimitPerPeriod).toBeNull();
    expect(t.subscriptionStatus).toBe('ACTIVE');
  });

  it('en GRACIA conserva la comisión del plan pagado', () => {
    expect(pickTerms(plan('particular', 12) as any, sub('GRACE', 3) as any, null).commissionPercentage.toString()).toBe('3');
  });

  it('suscripción VENCIDA o CANCELADA: vuelve a la comisión sin suscripción', () => {
    expect(pickTerms(plan('particular', 12) as any, sub('EXPIRED', 3) as any, null).commissionPercentage.toString()).toBe('12');
    expect(pickTerms(plan('particular', 12) as any, sub('CANCELLED', 3) as any, null).commissionPercentage.toString()).toBe('12');
  });

  it('solo suscripción (comisión 0 %)', () => {
    expect(pickTerms(plan('particular', 12) as any, sub('ACTIVE', 0) as any, null).commissionPercentage.toString()).toBe('0');
  });

  it('plan sin opción NONE y sin suscripción: usa la NONE del plan por defecto', () => {
    const t = pickTerms(plan('pro', null) as any, null, plan('particular', 12) as any);
    expect(t.commissionPercentage.toString()).toBe('12');
    expect(t.planCode).toBe('PARTICULAR');
  });

  it('sin ninguna opción NONE: comisión de último recurso (5 %)', () => {
    expect(pickTerms(plan('pro', null) as any, null, null).commissionPercentage.toString()).toBe('5');
  });
});

describe('resolveSellerTerms', () => {
  it('lee la suscripción vigente y el plan de la tienda', async () => {
    const db = {
      sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 's1', plan: plan('particular', 12) }) },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(sub('ACTIVE', 2.5)) },
      subscriptionPlan: { findFirst: jest.fn() },
    };
    const t = await resolveSellerTerms(db as any, 's1');
    expect(t.commissionPercentage.toString()).toBe('2.5');
    expect(db.sellerSubscription.findFirst.mock.calls[0][0].where).toEqual({ sellerId: 's1', status: { in: ['ACTIVE', 'GRACE'] } });
    expect(db.subscriptionPlan.findFirst).not.toHaveBeenCalled();
  });

  it('solo consulta el plan por defecto si hace falta', async () => {
    const db = {
      sellerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 's1', plan: plan('pro', null) }) },
      sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(plan('particular', 12)) },
    };
    expect((await resolveSellerTerms(db as any, 's1')).commissionPercentage.toString()).toBe('12');
    expect(db.subscriptionPlan.findFirst).toHaveBeenCalled();
  });
});

describe('períodos', () => {
  it('mensual respeta el fin de mes y anual suma 12 meses', () => {
    expect(addMonths(new Date('2026-01-31T10:00:00Z'), 1).toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(periodEnd(new Date('2026-10-13T00:00:00Z'), 'ANNUAL')!.toISOString()).toBe('2027-10-13T00:00:00.000Z');
    expect(periodEnd(new Date(), 'NONE')).toBeNull();
  });

  it('precio mensual equivalente (para saber si sube o baja de plan)', () => {
    expect(monthlyEquivalent(1200, 'ANNUAL').toString()).toBe('100');
    expect(monthlyEquivalent(49, 'MONTHLY').toString()).toBe('49');
    expect(monthlyEquivalent(0, 'NONE').toString()).toBe('0');
  });
});
