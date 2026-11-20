import { Prisma } from '@prisma/client';
import { resolveDisplayName } from '../users/display-name.util';
import { boliviaDayLabel, isoDay } from './warehouses/route-window.util';

/** Datos del repartidor que se exponen en envíos y órdenes. */
export const RIDER_CONTACT_SELECT = {
  id: true,
  userId: true,
  vehicleType: true,
  licensePlate: true,
  user: { select: { email: true, displayName: true, phone: true } },
} satisfies Prisma.DeliveryProfileSelect;

export type RiderContactRow = Prisma.DeliveryProfileGetPayload<{ select: typeof RIDER_CONTACT_SELECT }>;

export function riderContact(p: RiderContactRow | null | undefined) {
  if (!p) return null;
  return {
    id: p.id,
    displayName: resolveDisplayName(p.user),
    phone: p.user?.phone ?? null,
    vehicleType: p.vehicleType,
    licensePlate: p.licensePlate,
  };
}

/**
 * Envío público: sin el PIN cifrado y con `pickupRider` / `dropoffRider`
 * ({ id, displayName, phone, vehicleType, licensePlate }) en lugar de las
 * relaciones crudas.
 */
export function withRiders<
  T extends {
    deliveryCodeEnc?: string | null;
    pickupDelivery?: RiderContactRow | null;
    dropoffDelivery?: RiderContactRow | null;
  },
>(shipment: T) {
  const { deliveryCodeEnc, pickupDelivery, dropoffDelivery, ...rest } = shipment;
  // B4 del 19-11: el día estimado como "YYYY-MM-DD" (hora de Bolivia) y su texto
  // («hoy», «mañana», «el vie 20 nov»). Antes iba "…T00:00:00.000Z" y el front lo
  // mostraba un día antes (UTC-4).
  const est = (rest as { estimatedDispatchDate?: Date | string | null }).estimatedDispatchDate;
  const dispatch = est instanceof Date ? { estimatedDispatchDate: isoDay(est), estimatedDispatchLabel: boliviaDayLabel(est) } : {};
  return {
    ...rest,
    ...dispatch,
    pickupRider: riderContact(pickupDelivery),
    dropoffRider: riderContact(dropoffDelivery),
  };
}

/** Include de Prisma para traer los repartidores de un envío. */
export const SHIPMENT_RIDERS_INCLUDE = {
  pickupDelivery: { select: RIDER_CONTACT_SELECT },
  dropoffDelivery: { select: RIDER_CONTACT_SELECT },
} satisfies Prisma.ShipmentInclude;
