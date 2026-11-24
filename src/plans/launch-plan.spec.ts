import { pickTerms } from './commission.util';
import { TRIAL_NOTE, grantLaunchTrial, trialOpen } from './launch-trial.util';

/** Plan del lanzamiento: 1 mes gratis por defecto, luego 60 Bs/mes y 0% comisión. */
describe('plan del lanzamiento', () => {
  const sinSub = { id: 'p0', code: 'SIN_SUSCRIPCION', name: 'Sin suscripción', salesLimitPerPeriod: null, activeProductsLimit: null, canSell: false, options: [{ billingPeriod: 'NONE' as any, commissionPercentage: 0, isActive: true }] };
  const tienda = { id: 'p1', code: 'TIENDA', name: 'Tienda', salesLimitPerPeriod: null, activeProductsLimit: null, canSell: true, options: [] };

  it('sin suscripción vigente la tienda no vende', () => {
    expect(pickTerms(sinSub, null, sinSub).canSell).toBe(false);
  });

  it('con la suscripción (prueba o pagada) vende, sin comisión ni límite', () => {
    const t = pickTerms(sinSub, { id: 's1', status: 'ACTIVE' as any, billingPeriod: 'MONTHLY' as any, commissionSnapshot: 0, currentPeriodEnd: new Date(), plan: tienda }, sinSub);
    expect(t.canSell).toBe(true);
    expect(Number(t.commissionPercentage.toString())).toBe(0);
    expect(t.salesLimitPerPeriod).toBeNull();
  });

  it('suscripción vencida: vuelve a no vender', () => {
    const t = pickTerms(sinSub, { id: 's1', status: 'EXPIRED' as any, billingPeriod: 'MONTHLY' as any, commissionSnapshot: 0, currentPeriodEnd: new Date(), plan: tienda }, sinSub);
    expect(t.canSell).toBe(false);
  });

  it('la prueba se da hasta LAUNCH_TRIAL_UNTIL (fin del día en Bolivia)', () => {
    expect(trialOpen(new Date('2026-12-31T12:00:00Z'), '', 3)).toBe(true);
    expect(trialOpen(new Date('2027-01-01T03:59:00Z'), '2026-12-31', 3)).toBe(true);
    expect(trialOpen(new Date('2027-01-01T04:01:00Z'), '2026-12-31', 3)).toBe(false);
    expect(trialOpen(new Date(), '', 0)).toBe(false);
  });

  describe('grantLaunchTrial', () => {
    let db: any;
    beforeEach(() => {
      db = {
        subscriptionPlan: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', isActive: true, deletedAt: null }) },
        planOption: { findFirst: jest.fn().mockResolvedValue({ id: 'o1' }) },
        sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 's1', ...data })) },
        sellerProfile: { update: jest.fn() },
      };
    });

    it('1 mes ACTIVE por defecto a 0 Bs con renovación automática y deja la tienda en el plan', async () => {
      const now = new Date('2026-11-19T12:00:00Z');
      const env = jest.replaceProperty(process, 'env', { ...process.env, LAUNCH_TRIAL_MONTHS: undefined });
      let grantDefaultTrial!: typeof grantLaunchTrial;
      try {
        jest.isolateModules(() => {
          grantDefaultTrial = jest.requireActual<typeof import('./launch-trial.util')>('./launch-trial.util').grantLaunchTrial;
        });
      } finally {
        env.restore();
      }
      const sub = await grantDefaultTrial(db, 'seller1', now);
      expect(sub).toEqual(expect.objectContaining({ status: 'ACTIVE', priceSnapshot: 0, commissionSnapshot: 0, autoRenew: true, note: TRIAL_NOTE }));
      expect(sub!.currentPeriodEnd.toISOString()).toBe('2026-12-19T12:00:00.000Z');
      expect(db.sellerProfile.update).toHaveBeenCalledWith({ where: { id: 'seller1' }, data: { planId: 'p1' } });
    });

    it('una sola vez por tienda (ya tuvo prueba o tiene suscripción vigente)', async () => {
      db.sellerSubscription.findFirst.mockResolvedValue({ id: 'old' });
      await expect(grantLaunchTrial(db, 'seller1', new Date(), 3)).resolves.toBeNull();
      expect(db.sellerSubscription.create).not.toHaveBeenCalled();
    });
  });
});
