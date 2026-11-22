import { Prisma } from '@prisma/client';
import { assignStoreServiceFees, serviceFeeFor } from './service-fee.util';

it.each([
  ['5000.00', '2'], ['5000.01', '5'],
  ['10000.00', '5'], ['10000.01', '10'],
  ['20000.00', '10'], ['20000.01', '20'],
  ['30000.00', '20'], ['30000.01', '50'],
])('charges %s at the inclusive tier boundary', (subtotal, fee) => {
  expect(serviceFeeFor(new Prisma.Decimal(subtotal)).toString()).toBe(fee);
});

it('charges each seller once, using the combined subtotal and first order', () => {
  const line = (sellerId: string, price: string) => ({
    product: { sellerId, seller: { storeName: sellerId } },
    lineTotal: new Prisma.Decimal(price),
    serviceFee: new Prisma.Decimal(0),
  });
  const lines = [line('a', '5000'), line('b', '3'), line('a', '0.01')];
  const stores = assignStoreServiceFees(lines);
  expect(stores.map(({ sellerId, serviceFeeAmount }) => [sellerId, serviceFeeAmount.toString()])).toEqual([['a', '5'], ['b', '2']]);
  expect(lines.map(({ serviceFee }) => serviceFee.toString())).toEqual(['5', '2', '0']);
});
