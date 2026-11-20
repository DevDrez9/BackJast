import { assertEarningsReport, planBenefits } from './plan-benefits.util';

describe('beneficios de plan', () => {
  it('lista los beneficios para mostrar; lives aparece como "próximamente"', () => {
    const b = planBenefits({ hasEarningsReport: true, hasLivesWithoutVerification: true, featuredEverySales: 100, featuredRewardDays: 7 });
    expect(b.map((x) => x.code)).toEqual(['EARNINGS_REPORT', 'FEATURED_EVERY_SALES', 'LIVES_WITHOUT_VERIFICATION']);
    expect(b.find((x) => x.code === 'FEATURED_EVERY_SALES')!.label).toBe('1 producto destacado gratis (7 días) cada 100 ventas');
    expect(b.find((x) => x.code === 'LIVES_WITHOUT_VERIFICATION')!.comingSoon).toBe(true);
    expect(b.find((x) => x.code === 'EARNINGS_REPORT')!.comingSoon).toBe(false);
  });

  it('un plan sin beneficios no muestra ninguno', () => {
    expect(planBenefits({ hasEarningsReport: false, hasLivesWithoutVerification: false, featuredEverySales: null })).toEqual([]);
    expect(planBenefits(null)).toEqual([]);
  });

  it('el reporte de ganancias solo con el beneficio', () => {
    expect(() => assertEarningsReport({ hasEarningsReport: false })).toThrow('beneficio de suscripción');
    expect(() => assertEarningsReport(null)).toThrow('beneficio de suscripción');
    expect(() => assertEarningsReport({ hasEarningsReport: true })).not.toThrow();
  });
});
