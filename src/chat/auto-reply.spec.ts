import { buildAutoReplyText, DEFAULT_AUTO_REPLY_CLOSING } from './auto-reply';

describe('buildAutoReplyText', () => {
  const base = {
    product: { title: 'Jean slim', price: 200, stockAvailable: 3, measurements: null, seller: { storeName: 'Denim BO', autoReplyTemplate: null } },
    offer: null,
    delivery: null,
  };

  it('incluye producto, precio, stock y cierre por defecto', () => {
    const text = buildAutoReplyText(base);
    expect(text).toContain('"Jean slim" de Denim BO');
    expect(text).toContain('Precio: Bs 200.00');
    expect(text).toContain('Disponibles: 3');
    expect(text.endsWith(DEFAULT_AUTO_REPLY_CLOSING)).toBe(true);
  });

  it('muestra la oferta, el envío interciudad y reemplaza las variables de la plantilla', () => {
    const text = buildAutoReplyText({
      ...base,
      product: { ...base.product, seller: { storeName: 'Denim BO', autoReplyTemplate: 'En {tienda}, {producto} a {precio}.' } },
      offer: { discountType: 'FIXED_AMOUNT', discountValue: 50 },
      delivery: { city: 'Sucre', total: '50.00', isIntercity: true, estimatedDays: 3 },
    });
    expect(text).toContain('Bs 150.00 (antes Bs 200.00)');
    expect(text).toContain('Envío a Sucre: Bs 50.00 (desde otra ciudad, ~3 día(s))');
    expect(text).toContain('En Denim BO, Jean slim a Bs 150.00.');
  });

  it('envío local: muestra también el costo con delivery prioritario si la ciudad lo tiene', () => {
    const conPrioritario = buildAutoReplyText({
      ...base,
      delivery: { city: 'La Paz', total: '15.00', isIntercity: false, estimatedDays: 0, priorityTotal: '25.00' },
    });
    expect(conPrioritario).toContain('Envío a La Paz: Bs 15.00 (prioritario: Bs 25.00)');

    const sinPrioritario = buildAutoReplyText({
      ...base,
      delivery: { city: 'La Paz', total: '15.00', isIntercity: false, estimatedDays: 0, priorityTotal: null },
    });
    expect(sinPrioritario).toContain('Envío a La Paz: Bs 15.00');
    expect(sinPrioritario).not.toContain('prioritario');
  });

  it('sin stock lo indica', () => {
    expect(buildAutoReplyText({ ...base, product: { ...base.product, stockAvailable: 0 } })).toContain('Sin stock por el momento');
  });
});
