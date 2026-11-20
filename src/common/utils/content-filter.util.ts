// ==========================================================================
// Utilidades de filtrado/saneamiento de texto libre generado por usuarios
// (reseñas, comentarios, etc.).
//
// Reglas equivalentes en espíritu a las que ya usa el módulo de Chat
// (`ChatService.isMessageFlagged` / `sanitizeContent`), pero implementadas
// aquí como funciones puras e independientes para no acoplar ambos módulos
// ni arriesgar el comportamiento ya auditado del chat (Módulo 5).
//
// Sigue siendo un filtro de primera línea (lista de palabras + patrones),
// no una solución definitiva: cualquier lista de palabras/patrones es
// evadible con suficiente esfuerzo. Ver la nota equivalente en ChatService.
// ==========================================================================

const BANNED_WORDS = ['mierda', 'puta', 'carajo', 'imbecil', 'estupido'];

const NUMBER_WORDS: Record<string, string> = {
  cero: '0', zero: '0',
  uno: '1', un: '1', una: '1',
  dos: '2',
  tres: '3',
  cuatro: '4',
  cinco: '5',
  seis: '6',
  siete: '7',
  ocho: '8',
  nueve: '9',
  diez: '10',
  veinte: '20',
  treinta: '30',
  cuarenta: '40',
  cincuenta: '50',
  sesenta: '60',
  setenta: '70',
  ochenta: '80',
  noventa: '90',
};

/**
 * Quita acentos/diacríticos para que el filtro no se pueda evadir con
 * "múdate" vs "mudate", etc.
 */
function stripAccents(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/**
 * Devuelve true si el texto contiene palabras prohibidas, enlaces/dominios,
 * variantes evasivas de "wa.me", o 8+ dígitos (posible teléfono) — mismo
 * criterio que usa el chat, aplicado aquí a texto público como una reseña.
 */
export function isTextFlagged(content: string): boolean {
  const lower = stripAccents(content.toLowerCase());
  const collapsed = lower.replace(/[^a-z0-9]/g, '');

  // 1. Palabras prohibidas (normal y sin separadores/acentos)
  for (const word of BANNED_WORDS) {
    if (lower.includes(word) || collapsed.includes(word)) {
      return true;
    }
  }

  // 2. Enlaces (HTTP, WWW, dominios conocidos, wa.me) y variantes evasivas
  const linkRegex = /(https?:\/\/[^\s]+)|(www\.[^\s]+)|([a-zA-Z0-9-]+\.(com|net|org|bo|info|biz))|(wa\.me\/\d+)/gi;
  if (linkRegex.test(lower)) {
    return true;
  }
  if (/wa\W*me/i.test(lower) || /wame\d*/.test(collapsed)) {
    return true;
  }
  if (/[a-z0-9]{2,}(com|net|org|info|biz)\b/.test(collapsed)) {
    return true;
  }

  // 3. 8 o más dígitos (posible teléfono), escritos con números o palabras
  let numeric = lower;
  for (const [word, digit] of Object.entries(NUMBER_WORDS)) {
    const regex = new RegExp(`\\b${word}\\b`, 'g');
    numeric = numeric.replace(regex, digit);
  }
  const digitsSpaced = numeric.match(/\d/g);
  const digitsCollapsed = collapsed.match(/\d/g);
  const count = Math.max(digitsSpaced ? digitsSpaced.length : 0, digitsCollapsed ? digitsCollapsed.length : 0);

  return count >= 8;
}

/**
 * Defensa en profundidad contra XSS almacenado: quita tags HTML, recorta
 * espacios y aplica un tope de longitud como respaldo del límite ya
 * impuesto por el DTO (@MaxLength).
 */
export function sanitizeText(content: string, maxLength = 1000): string {
  return content.replace(/<[^>]*>/g, '').trim().slice(0, maxLength);
}
