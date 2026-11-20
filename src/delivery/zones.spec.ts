import { canonicalCity, normalizeCity, zoneKey } from './zones';

describe('zonas de reparto y ciudades', () => {
  it('normaliza tildes, mayúsculas, signos y espacios', () => {
    expect(normalizeCity('  Potosí ')).toBe('potosi');
    expect(normalizeCity('Sta.  Cruz')).toBe('sta cruz');
  });

  it('corrige variantes comunes al nombre canónico', () => {
    expect(canonicalCity('santa cruz de la sierra')).toBe('Santa Cruz');
    expect(canonicalCity('STA CRUZ')).toBe('Santa Cruz');
    expect(canonicalCity(' el alto ')).toBe('El Alto');
    expect(canonicalCity('cbba')).toBe('Cochabamba');
    expect(canonicalCity('la paz')).toBe('La Paz');
  });

  it('una ciudad desconocida se respeta (recortada)', () => {
    expect(canonicalCity('  San   Ignacio de Velasco ')).toBe('San Ignacio de Velasco');
    expect(canonicalCity(undefined)).toBeUndefined();
  });

  it('La Paz, El Alto y Viacha son la misma zona; Oruro no', () => {
    const lp = zoneKey('LA_PAZ', 'La Paz');
    expect(zoneKey('LA_PAZ', 'El Alto')).toBe(lp);
    expect(zoneKey('LA_PAZ', 'viacha')).toBe(lp);
    expect(zoneKey('ORURO', 'Oruro')).not.toBe(lp);
  });

  it('la zona depende también del departamento', () => {
    expect(zoneKey('LA_PAZ', 'Santa Cruz')).not.toBe(zoneKey('SANTA_CRUZ', 'Santa Cruz'));
  });

  it('ciudades fuera de un área metropolitana son su propia zona', () => {
    expect(zoneKey('SANTA_CRUZ', 'Montero')).toBe('SANTA_CRUZ:montero');
    expect(zoneKey('SANTA_CRUZ', 'Warnes')).toBe(zoneKey('SANTA_CRUZ', 'Santa Cruz'));
  });
});
