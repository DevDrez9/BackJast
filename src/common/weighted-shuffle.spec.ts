import { spreadBySeller, weightedShuffle } from './weighted-shuffle';

it('mezcla con un orden estable por semilla sin mutar la entrada', () => {
  const rows = Object.freeze(Array.from({ length: 30 }, (_, i) => ({ id: String(i), weight: i + 1 })));
  const order = weightedShuffle(rows, 'seed01', row => row.weight);
  expect(weightedShuffle([...rows].reverse(), 'seed01', row => row.weight)).toEqual(order);
  expect(weightedShuffle(rows, 'seed02', row => row.weight)).not.toEqual(order);
  expect(new Set(order)).toEqual(new Set(rows));
});

it('aplaza las rachas por tienda y conserva hasta las filas sin separador', () => {
  const rows = Object.freeze(['a', 'a', 'a', 'a', 'b', 'c', 'c', 'd'].map((sellerId, id) => ({ id, sellerId })));
  expect(spreadBySeller(rows).map(row => row.id)).toEqual([0, 1, 4, 2, 3, 5, 6, 7]);
  const singleSeller = Array.from({ length: 5000 }, (_, id) => ({ id, sellerId: 'a' }));
  expect(spreadBySeller(singleSeller)).toEqual(singleSeller);
});
