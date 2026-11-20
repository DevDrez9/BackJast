/**
 * Quién originó un ticket. El ticket siempre se crea a nombre del comprador
 * (es el dueño del caso y lo ve en "Mis tickets"), pero las disputas por
 * entrega fallida o por plazo vencido las abre el repartidor, soporte o el
 * sistema. El origen se marca con un prefijo fijo en `reason`.
 */
export type TicketOrigin = 'USER' | 'RIDER' | 'SUPPORT' | 'SYSTEM';

export const TICKET_REASON_PREFIX = {
  RIDER_FAILED: 'Entrega fallida (reportada por el repartidor): ',
  SUPPORT_FAILED: 'Entrega fallida (registrada por soporte): ',
  AUTO_DISPUTE: 'Auto-disputa: ',
} as const;

export function ticketOrigin(reason: string | null | undefined): TicketOrigin {
  if (!reason) return 'USER';
  if (reason.startsWith(TICKET_REASON_PREFIX.RIDER_FAILED)) return 'RIDER';
  if (reason.startsWith(TICKET_REASON_PREFIX.SUPPORT_FAILED)) return 'SUPPORT';
  if (reason.startsWith(TICKET_REASON_PREFIX.AUTO_DISPUTE)) return 'SYSTEM';
  // Tickets anteriores a este cambio
  if (reason.startsWith('Entrega fallida: ')) return 'RIDER';
  return 'USER';
}

export const TICKET_ORIGIN_LABEL: Record<TicketOrigin, string> = {
  USER: 'el usuario',
  RIDER: 'el repartidor',
  SUPPORT: 'soporte',
  SYSTEM: 'el sistema',
};

/** Quién figura en «Reportado por»: el creador solo si lo abrió él (USER). */
export const TICKET_ORIGIN_REPORTER: Record<Exclude<TicketOrigin, 'USER'>, string> = {
  RIDER: 'Repartidor',
  SUPPORT: 'Soporte',
  SYSTEM: 'Sistema',
};

/** Texto del tema de una consulta general (no mostrar el enum crudo). */
export const SUPPORT_TOPIC_LABEL: Record<string, string> = {
  ACCOUNT: 'Cuenta',
  PAYOUT: 'Cobros',
  RIDER: 'Repartidor',
  OTHER: 'Otro',
};
