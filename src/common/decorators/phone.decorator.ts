import { Transform } from 'class-transformer';
import { isPhoneNumber, ValidateBy, ValidationOptions } from 'class-validator';
import { normalizePhone } from '../utils/phone.util';

export function IsAccountPhone(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy({
    name: 'isAccountPhone',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'string' && (/^\+591[567]\d{7}$/.test(value) || isPhoneNumber(value)),
      defaultMessage: () => 'Formato de número telefónico inválido',
    },
  }, options);
}

/** Celular de cuenta (login): normaliza a +591XXXXXXXX antes de validar. */
export const NormalizePhone = () => Transform(({ value }) => (typeof value === 'string' ? normalizePhone(value) : value));

/**
 * Teléfono de contacto (dirección, recojo, depósito, emergencia): mismo formato
 * que las cuentas (BN7 del 30-10). Un celular boliviano ("7000 0002",
 * "591 70000002") queda +591XXXXXXXX; un fijo de 7 dígitos solo sin espacios.
 */
export const CleanPhone = () => Transform(({ value }) => (typeof value === 'string' ? normalizePhone(value) : value));
