import { displayNameFromEmail, normalizeDisplayName, resolveDisplayName } from './display-name.util';

describe('displayName', () => {
  it('deriva el nombre de la parte local del correo', () => {
    expect(displayNameFromEmail('daniela.rojas@gmail.com')).toBe('Daniela Rojas');
    expect(displayNameFromEmail('juan_perez99@mail.com')).toBe('Juan Perez');
    expect(displayNameFromEmail('deleted_1700000000_ana-maria@x.com')).toBe('Ana Maria');
    expect(displayNameFromEmail('12345@x.com')).toBe('Usuario');
    expect(displayNameFromEmail(undefined)).toBe('Usuario');
  });

  it('normaliza el nombre enviado (espacios, HTML, mínimo 2 caracteres)', () => {
    expect(normalizeDisplayName('  Ana   María  ')).toBe('Ana María');
    expect(normalizeDisplayName('<b>Ana</b>')).toBe('Ana');
    expect(normalizeDisplayName('A')).toBeNull();
  });

  it('usa el guardado y si falta el derivado', () => {
    expect(resolveDisplayName({ displayName: 'Lucía', email: 'x@y.com' })).toBe('Lucía');
    expect(resolveDisplayName({ displayName: null, email: 'carlos.mamani@y.com' })).toBe('Carlos Mamani');
    expect(resolveDisplayName(null)).toBe('Usuario');
  });
});
