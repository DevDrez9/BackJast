import { buildLabelSvg } from './label-svg';

describe('etiqueta QR con el color de la zona', () => {
  it('lleva la franja del color y el código de la zona, el QR y sin datos del comprador', async () => {
    const svg = await buildLabelSvg({
      code: 'JP1.k1.abc',
      zone: { code: 'SOP', name: 'Sopocachi', color: '#1E88E5' },
      lines: ['Tienda <Demo>', '1 × Polera'],
      shortId: 'ABCD1234',
    });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('fill="#1E88E5"');
    expect(svg).toContain('>SOP<');
    expect(svg).toContain('Sopocachi');
    expect(svg).toContain('Tienda &lt;Demo&gt;'); // escapado
    expect(svg).toContain('#ABCD1234');
    expect((svg.match(/<svg/g) ?? []).length).toBe(2); // etiqueta + QR embebido
  });

  it('sin zona usa gris y lo indica', async () => {
    const svg = await buildLabelSvg({ code: 'x', zone: null, lines: [], shortId: 'X' });
    expect(svg).toContain('#9E9E9E');
    expect(svg).toContain('SIN ZONA');
  });
});
