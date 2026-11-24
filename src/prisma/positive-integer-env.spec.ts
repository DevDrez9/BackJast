import { positiveIntegerEnv } from '../common/config/positive-integer-env';

describe('positiveIntegerEnv', () => {
  it.each(['42', ' 42 '])('accepts a positive decimal integer (%j)', (value) => {
    expect(positiveIntegerEnv(value, 20)).toBe(42);
  });

  it.each([
    undefined,
    '',
    ' ',
    '0',
    '-1',
    '1.5',
    '20ms',
    '1e3',
    '0x10',
    'Infinity',
    '2147483648',
  ])('uses the fallback for invalid or out-of-range input (%j)', (value) => {
    expect(positiveIntegerEnv(value, 20)).toBe(20);
  });
});
