import { isProductMeasurementsRequired, isSellerIdentityRequired } from './app-settings';

it('solo activa las medidas obligatorias con el booleano true', async () => {
  const findUnique = jest.fn();
  for (const value of [undefined, true, false, 'true', 1, null]) {
    findUnique.mockResolvedValueOnce(value === undefined ? null : { value });
    expect(await isProductMeasurementsRequired({ appSetting: { findUnique } } as never)).toBe(value === true);
  }
  expect(findUnique).toHaveBeenCalledWith({ where: { key: 'products.measurementsRequired' } });
});

describe('isSellerIdentityRequired', () => {
  it('lee el ajuste en cada llamada y solo acepta el booleano true', async () => {
    const findUnique = jest.fn();
    const prisma = { appSetting: { findUnique } } as never;
    for (const value of [undefined, true, false, 'true', 1, null]) {
      findUnique.mockResolvedValueOnce(value === undefined ? null : { value });
      expect(await isSellerIdentityRequired(prisma)).toBe(value === true);
    }
    expect(findUnique).toHaveBeenCalledWith({ where: { key: 'sellers.identityRequired' } });
    expect(findUnique).toHaveBeenCalledTimes(6);
  });
});
