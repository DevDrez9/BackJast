import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { LoginDto } from '../../auth/dto/login.dto';
import { CreateAddressDto } from '../../users/addresses/address.dto';
import { normalizePhone, phoneLookupVariants, phoneSearchDigits } from './phone.util';

describe('phone.util', () => {
  it.each([
    ['70000002', '+59170000002'],
    ['7000 0002', '+59170000002'],
    ['+591 7000-0002', '+59170000002'],
    ['591 70000002', '+59170000002'],
    ['0059170000002', '+59170000002'],
    ['(+591) 70000002', '+59170000002'],
    ['+59170000002', '+59170000002'],
    ['+5491122334455', '+5491122334455'],
  ])('normalizePhone(%p) → %p', (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });

  it('variantes de búsqueda incluyen cuentas antiguas guardadas sin +591', () => {
    expect(phoneLookupVariants('+591 7000-0002')).toEqual(expect.arrayContaining(['+59170000002', '70000002', '59170000002']));
  });

  it.each([
    ['70000002', '70000002'],
    ['+591 7000-0002', '70000002'],
    ['59170000002', '70000002'],
    ['0002', '0002'],
    ['12', null],
    ['Daniela', null],
  ])('phoneSearchDigits(%p) → %p', (raw, expected) => {
    expect(phoneSearchDigits(raw)).toBe(expected);
  });

  it('LoginDto acepta el celular sin +591 y con espacios', () => {
    for (const phone of ['70000002', '+591 7000-0002', '591 70000002']) {
      const dto = plainToInstance(LoginDto, { phone, password: 'Jota12345!' });
      expect(validateSync(dto)).toEqual([]);
      expect(dto.phone).toBe('+59170000002');
    }
  });

  it('LoginDto sigue rechazando un número incompleto', () => {
    const dto = plainToInstance(LoginDto, { phone: '7000000', password: 'Jota12345!' });
    expect(validateSync(dto).map((e) => e.property)).toContain('phone');
  });

  it('dirección: "+591 70000002" ya no es "Teléfono inválido"', () => {
    const dto = plainToInstance(CreateAddressDto, { phone: '+591 7000-0002' });
    const phoneErrors = validateSync(dto).filter((e) => e.property === 'phone');
    expect(phoneErrors).toEqual([]);
    expect(dto.phone).toBe('+59170000002');
  });
});
