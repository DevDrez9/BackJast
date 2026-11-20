import { Transform } from 'class-transformer';
import { normalizePhone } from '../utils/phone.util';

/** Celular de cuenta (login): normaliza a +591XXXXXXXX antes de validar. */
export const NormalizePhone = () => Transform(({ value }) => (typeof value === 'string' ? normalizePhone(value) : value));

/**
 * Teléfono de contacto (dirección, recojo, depósito, emergencia): mismo formato
 * que las cuentas (BN7 del 30-10). Un celular boliviano ("7000 0002",
 * "591 70000002") queda +591XXXXXXXX; un fijo de 7 dígitos solo sin espacios.
 */
export const CleanPhone = () => Transform(({ value }) => (typeof value === 'string' ? normalizePhone(value) : value));
