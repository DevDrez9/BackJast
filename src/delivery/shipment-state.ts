import { BadRequestException } from '@nestjs/common';
import { DeliveryStatus } from '@prisma/client';

/**
 * Máquina de estados de un envío (Shipment). Funciones puras: se testean sin
 * base de datos y las usan DeliveryService, DeliveryAdminService y OrdersService.
 *
 * Prioritario (directo, sin depósito):
 *   AWAITING_STORE → READY_FOR_PICKUP → ASSIGNED → PICKED_UP → IN_TRANSIT → DELIVERED
 * Estándar (todo pasa por el depósito; los paquetes se recogen en rutas):
 *   local:       AWAITING_STORE → READY_FOR_PICKUP → AT_WAREHOUSE → IN_TRANSIT → DELIVERED
 *   interciudad: ... → AT_WAREHOUSE → WITH_CARRIER → AT_DEST_CITY (depósito destino) → IN_TRANSIT → DELIVERED
 *   ciudad sin delivery (carrierPickup): ... → WITH_CARRIER → AT_DEST_CITY (oficina de la transportadora) → DELIVERED (lo recoge el comprador)
 * Envíos estándar creados antes del depósito (sin originWarehouseId) siguen la ruta prioritaria/vieja.
 * Falla: IN_TRANSIT → FAILED_DELIVERY → (IN_TRANSIT | AT_WAREHOUSE | AT_DEST_CITY | RETURNED_TO_STORE)
 */
export type ShipmentActor =
  | 'SYSTEM'            // transiciones automáticas (todas las órdenes listas / recogidas)
  | 'PICKUP_DELIVERY'   // repartidor de origen asignado
  | 'DROPOFF_DELIVERY'  // repartidor que entrega al comprador (= origen si es local)
  | 'WAREHOUSE'         // operador del depósito
  | 'RUN_RIDER'         // repartidor de una ruta estándar (carga en el depósito)
  | 'BUYER'             // comprador que recogió en la transportadora (carrierPickup)
  | 'ADMIN';

interface Rule {
  from: DeliveryStatus[];
  actors: ShipmentActor[];
  /** undefined = aplica a ambas rutas */
  intercity?: boolean;
}

const S = DeliveryStatus;

const RULES: Partial<Record<DeliveryStatus, Rule[]>> = {
  [S.READY_FOR_PICKUP]: [{ from: [S.AWAITING_STORE], actors: ['SYSTEM'] }],
  [S.ASSIGNED]: [{ from: [S.READY_FOR_PICKUP, S.ASSIGNED], actors: ['PICKUP_DELIVERY', 'ADMIN'] }],
  [S.PICKED_UP]: [{ from: [S.ASSIGNED], actors: ['SYSTEM'] }],
  [S.AT_WAREHOUSE]: [
    { from: [S.READY_FOR_PICKUP, S.AWAITING_STORE], actors: ['SYSTEM', 'WAREHOUSE'] }, // último paquete recibido
    { from: [S.FAILED_DELIVERY], actors: ['ADMIN', 'WAREHOUSE'], intercity: false }, // vuelve al depósito para reintentar
  ],
  [S.WITH_CARRIER]: [
    { from: [S.PICKED_UP], actors: ['PICKUP_DELIVERY', 'ADMIN'], intercity: true },
    { from: [S.AT_WAREHOUSE], actors: ['WAREHOUSE', 'ADMIN'], intercity: true },
  ],
  [S.AT_DEST_CITY]: [
    { from: [S.WITH_CARRIER], actors: ['ADMIN', 'WAREHOUSE'], intercity: true },
    { from: [S.FAILED_DELIVERY], actors: ['ADMIN', 'WAREHOUSE'], intercity: true },
  ],
  [S.IN_TRANSIT]: [
    { from: [S.PICKED_UP], actors: ['PICKUP_DELIVERY', 'ADMIN'], intercity: false },
    { from: [S.AT_WAREHOUSE], actors: ['RUN_RIDER', 'ADMIN'], intercity: false },
    { from: [S.AT_DEST_CITY], actors: ['DROPOFF_DELIVERY', 'RUN_RIDER', 'ADMIN'], intercity: true },
    { from: [S.FAILED_DELIVERY], actors: ['ADMIN'] }, // reintento
  ],
  [S.DELIVERED]: [
    { from: [S.IN_TRANSIT], actors: ['DROPOFF_DELIVERY'] },
    // Ciudad sin delivery (19-11): lo recoge el comprador en la transportadora.
    // Solo para envíos con carrierPickup (lo controla CarrierPickupService).
    { from: [S.AT_DEST_CITY], actors: ['BUYER', 'ADMIN', 'SYSTEM'], intercity: true },
  ],
  [S.FAILED_DELIVERY]: [{ from: [S.IN_TRANSIT], actors: ['DROPOFF_DELIVERY', 'ADMIN'] }],
  [S.RETURNED_TO_STORE]: [{ from: [S.FAILED_DELIVERY], actors: ['ADMIN'] }],
};

export function canTransition(
  from: DeliveryStatus,
  to: DeliveryStatus,
  actor: ShipmentActor,
  isIntercity: boolean,
): boolean {
  const rules = RULES[to] ?? [];
  return rules.some(
    (r) =>
      r.from.includes(from) &&
      r.actors.includes(actor) &&
      (r.intercity === undefined || r.intercity === isIntercity),
  );
}

export function assertTransition(
  from: DeliveryStatus,
  to: DeliveryStatus,
  actor: ShipmentActor,
  isIntercity: boolean,
): void {
  if (!canTransition(from, to, actor, isIntercity)) {
    throw new BadRequestException(`No se puede pasar el envío de ${from} a ${to}`);
  }
}

/** Estados en los que el envío ya no se mueve. */
export const FINAL_STATUSES: DeliveryStatus[] = [S.DELIVERED, S.RETURNED_TO_STORE];

/** Horas que tiene el comprador para reclamar tras la entrega antes de liberar el pago. */
export const ESCROW_CONFIRMATION_HOURS = Number(process.env.ESCROW_CONFIRMATION_HOURS) || 24;

/** Intentos de PIN permitidos al entregar. */
export const MAX_DELIVERY_CODE_ATTEMPTS = 5;

export function confirmationDeadlineFrom(date = new Date()): Date {
  return new Date(date.getTime() + ESCROW_CONFIRMATION_HOURS * 60 * 60 * 1000);
}

/** Normalización y zonas de ciudades: ver ./zones.ts */
export { normalizeCity, canonicalCity, cityKey, zoneKey } from './zones';
