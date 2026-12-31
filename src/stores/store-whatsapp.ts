import { isPhoneNumber } from 'class-validator';
import { normalizePhone } from '../common/utils/phone.util';

export const whatsappSettingsSelect = {
  showWhatsapp: true,
  user: { select: { phone: true, status: true, deletedAt: true } },
} as const;

export function storeWhatsappPhone(store: {
  showWhatsapp?: boolean;
  user?: { phone: string; status: string; deletedAt: Date | null };
}): string | null {
  if (!store.showWhatsapp || store.user?.status !== 'ACTIVE' || store.user.deletedAt) return null;
  const phone = normalizePhone(store.user.phone);
  return /^\+591[567]\d{7}$/.test(phone) || isPhoneNumber(phone) ? phone.slice(1) : null;
}
