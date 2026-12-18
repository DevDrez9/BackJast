import { validateMeasurements, MSG_MEASUREMENTS_REQUIRED } from './measurements.validator';

describe('validateMeasurements (medidas de ropa en JSON)', () => {
  const poleras = { required: true, fields: ['largo', 'ancho_pecho', 'hombros', 'largo_manga'] };
  const ok = { sizes: { S: { largo: 68, ancho_pecho: 48, hombros: 42, largo_manga: 20 }, M: { largo: 70, ancho_pecho: 51, hombros: 44, largo_manga: 21 } } };

  it('acepta omitir tallas opcionales y valida los valores enviados', () => {
    const rules = { required: false, fields: ['largo', 'ancho'], sizes: ['M', 'L'] };
    expect(validateMeasurements({ sizes: { M: { largo: 60 } } }, rules)?.sizes).toEqual({ M: { largo: 60 } });
    for (const largo of [0, 301, '60', false]) {
      expect(() => validateMeasurements({ sizes: { M: { largo } } }, rules)).toThrow();
    }
  });

  it('obligatorio para tiendas de ropa', () => {
    expect(() => validateMeasurements(undefined, poleras)).toThrow(MSG_MEASUREMENTS_REQUIRED);
  });

  it('opcional si la categoría no lo exige', () => {
    expect(validateMeasurements(undefined, { required: false, fields: [] })).toBeNull();
  });

  it('acepta y normaliza (unit cm por defecto, 1 decimal)', () => {
    const res = validateMeasurements({ ...ok, sizes: { ...ok.sizes, M: { ...ok.sizes.M, largo: 70.26 } } }, poleras)!;
    expect(res.unit).toBe('cm');
    expect(res.sizes.M.largo).toBe(70.3);
  });

  it.each([
    [{ sizes: { M: { largo: 70, ancho_pecho: 51, hombros: 44 } } }, 'Falta la medida "largo_manga" en la talla M'],
    [{ sizes: {} }, 'Indica las medidas de al menos una talla'],
    [{ unit: 'in', ...ok }, 'La unidad de las medidas debe ser "cm"'],
    [{ ...ok, color: 'rojo' }, 'Campo no permitido en measurements: "color"'],
    [{ sizes: { M: { ...ok.sizes.M, peso: 3 } } }, 'Medida no permitida en la talla M: "peso"'],
    [{ sizes: { M: { ...ok.sizes.M, largo: -1 } } }, 'debe ser un número mayor a 0'],
    [{ sizes: { M: { ...ok.sizes.M, largo: 400 } } }, 'debe ser un número mayor a 0 y hasta 300 cm'],
    [{ sizes: { M: { ...ok.sizes.M, largo: '70' } } }, 'debe ser un número'],
    [{ sizes: { '<script>': ok.sizes.M } }, 'Talla inválida'],
    [[1, 2], 'measurements debe ser un objeto'],
  ])('rechaza %#', (input, msg) => {
    expect(() => validateMeasurements(input, poleras)).toThrow(msg);
  });

  it('exige las tallas de las variantes', () => {
    expect(() => validateMeasurements(ok, { ...poleras, sizes: ['S', 'M', 'L'] })).toThrow('Faltan las medidas de la talla L');
  });

  it('subcategoría sin medidas definidas: exige largo y ancho', () => {
    expect(() => validateMeasurements({ sizes: { U: { largo: 50 } } }, { required: true, fields: [] })).toThrow('Falta la medida "ancho"');
  });

  it('rechaza JSON de más de 8 KB', () => {
    const sizes: any = {};
    for (let i = 0; i < 20; i++) sizes[`T${i}`] = { largo: 1, ancho: 1, notes: 'x'.repeat(500) };
    expect(() => validateMeasurements({ sizes }, { required: true, fields: [] })).toThrow('demasiado grande');
  });
});
