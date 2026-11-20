import { Prisma } from '@prisma/client';
import { formatBs } from './money-format.util';

describe('formatBs', () => {
  it('sin decimales cuando el monto es entero', () => {
    expect(formatBs(146)).toBe('Bs 146');
    expect(formatBs(new Prisma.Decimal('146.00'))).toBe('Bs 146');
  });
  it('coma decimal y punto de miles, como la app', () => {
    expect(formatBs('179.8')).toBe('Bs 179,80');
    expect(formatBs(1234.5)).toBe('Bs 1.234,50');
  });
  it('null o vacío → Bs 0', () => {
    expect(formatBs(null)).toBe('Bs 0');
  });
});
