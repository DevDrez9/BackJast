import { productSizes, resolveSize } from './sizes.util';

describe('tallas del producto', () => {
  const polera = { title: 'Polera', measurements: { unit: 'cm', sizes: { S: { largo: 68 }, M: { largo: 70 } } } };
  const celular = { title: 'Celular', measurements: null };

  it('las tallas son las claves de measurements.sizes', () => {
    expect(productSizes(polera)).toEqual(['S', 'M']);
    expect(productSizes(celular)).toEqual([]);
  });

  it('exige talla válida si el producto tiene tallas y devuelve la clave guardada', () => {
    expect(resolveSize(polera, 'm')).toBe('M');
    expect(() => resolveSize(polera, undefined)).toThrow('Elige una talla para "Polera" (S, M)');
    expect(() => resolveSize(polera, 'XL')).toThrow('La talla XL no existe');
  });

  it('un producto sin tallas no acepta talla', () => {
    expect(resolveSize(celular, undefined)).toBeNull();
    expect(resolveSize(celular, '  ')).toBeNull();
    expect(() => resolveSize(celular, 'M')).toThrow('no se vende por talla');
  });
});
