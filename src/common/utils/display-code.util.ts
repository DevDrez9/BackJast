/**
 * Códigos cortos que ve la gente (los mismos que muestra la app):
 * orden "#JST-06B14F02", ticket "#17E40CA6". Son el inicio del id en
 * mayúsculas; el panel de soporte ya busca por ese prefijo.
 */
export function orderCode(id: string): string {
  return `#JST-${id.slice(0, 8).toUpperCase()}`;
}

export function ticketCode(id: string): string {
  return `#${id.slice(0, 8).toUpperCase()}`;
}
