import { captionProblem, isTextFlagged } from './content-filter.util';

describe('captionProblem', () => {
  it.each([
    'puta',
    'mierdas',
    'Carajo',
    'IMBÉCILES',
    'estúpido',
    'p u t a',
    'p.u.t.a',
    'ｐ．ｕ．ｔ．ａｓ',
  ])('detecta una palabra prohibida en %s', (text) => {
    expect(captionProblem(text)).toBe('WORD');
  });

  it.each([
    'http://ejemplo.xyz',
    'https://ejemplo.xyz',
    'www.ejemplo.xyz',
    'tienda.com',
    'tienda.net',
    'tienda.org',
    'tienda.bo',
    'tienda.info',
    'tienda.biz',
    'tienda punto com',
    'tienda . com',
    't.me/tienda',
    'hola@example.com',
    'wa.me.evil.com/59170000002',
    'evilwhatsapp.com',
  ])('detecta un enlace en %s', (text) => {
    expect(captionProblem(text)).toBe('LINK');
  });

  it.each([
    '12345678',
    '123456789',
    '+59170000002',
    '59170000002',
    '0059170000002',
    '+591 7000-0002',
    '591 4123 4567',
    '00591-412-345-67',
    '+5914123-4567',
    '7000-0002',
    '700 00 002',
    '700-000-02',
    '70 00 00 02',
    '7 0 0 0 0 0 0 2',
    '7️⃣0️⃣0️⃣0️⃣0️⃣0️⃣0️⃣2️⃣',
    'siete cero cero cero cero cero cero dos',
    'mi número es 70000002',
    'llámame al siete cero cero cero cero cero cero dos',
    'wa.me/59170000002',
    'https://wa.me/59170000002',
    'whatsapp.com',
    'https://api.whatsapp.com/send?phone=59170000002',
    'chat.whatsapp.com/ABC123',
  ])('acepta el contacto %s', (text) => {
    expect(captionProblem(text)).toBeNull();
    expect(isTextFlagged(text)).toBe(false);
  });

  it.each([
    'computadora',
    'disputa',
    'reputación',
    'Hola. Bonito vestido',
    'Hola.cuanto cuesta',
    'Zapatos nuevos. Info al 70000002',
    'Equipos de internet',
    'nueva mercadería',
    'Escríbeme por WhatsApp',
    '50 60 70 80',
    '60, 58, 56, 54',
    '5000 - 6000',
    '5000 - 5000',
    'Tallas 36 38 40 42 a 120 Bs',
    'Vestidos de 150 a 180 Bs, tallas 38 y 40',
    'Jeans 3 x 100 Bs, tallas 28 30 32',
    'Tallas 36, 37, 38, 39, 40, 41, 42',
    'Tallas 5 6 7 8 9 10 11 12',
    'Precios 1.500 Bs y 2.000 Bs',
    'una blusa, dos poleras y tres jeans a 100 Bs',
  ])('acepta %s', (text) => {
    expect(captionProblem(text)).toBeNull();
  });
});

describe('isTextFlagged', () => {
  it.each(['t.me/tienda', 'ejemplo.xyz', 'wa.me.evil.com', 'evilwhatsapp.com', 'wa.me@evil.com', 'hola@example.com', 'imbécil'])('rechaza %s aunque también haya un enlace permitido', (text) => {
    const mixed = `https://wa.me/59170000002 y ${text}`;
    expect(isTextFlagged(mixed)).toBe(true);
    expect(captionProblem(mixed)).not.toBeNull();
  });

  it('conserva el criterio de reseñas para coincidencias parciales', () => {
    expect(isTextFlagged('computadora')).toBe(true);
    expect(isTextFlagged('Equipos de internet')).toBe(true);
    expect(isTextFlagged('Vestido bonito')).toBe(false);
  });
});
