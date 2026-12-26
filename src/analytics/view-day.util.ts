export const BOLIVIA_TIMEZONE = 'America/La_Paz';

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BOLIVIA_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Día de Bolivia representado a medianoche UTC para columnas @db.Date. */
export function viewDay(date = new Date()): Date {
  return new Date(`${dayFormatter.format(date)}T00:00:00.000Z`);
}
