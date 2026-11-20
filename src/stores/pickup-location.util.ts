/** Mensaje cuando una tienda todavía no configuró dónde se recoge. */
export const pickupMissingMessage = (storeName: string) =>
  `La tienda ${storeName} aún no configuró su ubicación de recojo (zona y pin en el mapa)`;

/**
 * ¿La tienda puede vender? Necesita zona de recojo, pin y ciudad. Ya no se
 * pide una dirección escrita: el repartidor llega por el pin.
 */
export function hasPickupLocation(s: {
  pickupZoneId?: string | null;
  pickupLat?: unknown;
  pickupLng?: unknown;
  department?: unknown;
  city?: string | null;
}): boolean {
  return !!(s.pickupZoneId && s.pickupLat != null && s.pickupLng != null && s.department && s.city);
}
