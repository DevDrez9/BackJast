import { isPhoneNumber, validateSync } from 'class-validator';
import { IsAccountPhone } from './phone.decorator';

class PhoneDto {
  @IsAccountPhone()
  phone: string;
}

describe('IsAccountPhone', () => {
  const validate = (phone: unknown) => validateSync(Object.assign(new PhoneDto(), { phone }));

  it.each(['+59151234567', '+59171234567', '+59161234567', '+34612345678'])('acepta %s', phone => {
    expect(validate(phone)).toHaveLength(0);
  });

  it.each(['+5915123456', 'abc', 51234567])('rechaza %s', phone => {
    expect(validate(phone)[0].constraints).toEqual({ isAccountPhone: 'Formato de número telefónico inválido' });
  });

  it('delega el prefijo 4 a isPhoneNumber', () => {
    const phone = '+59141234567';
    expect(validate(phone).length === 0).toBe(isPhoneNumber(phone));
  });
});
