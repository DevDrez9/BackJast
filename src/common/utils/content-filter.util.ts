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

const captionWord = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:${BANNED_WORDS.map((word) =>
    word.split('').join('[^\\p{L}\\p{N}]*'),
  ).join('|')})(?:[^\\p{L}\\p{N}]*(?:e[^\\p{L}\\p{N}]*)?s)?(?![\\p{L}\\p{N}_])`,
  'u',
);

function isSizeOrPriceList(groups: string[]): boolean {
  const sizes = groups.every((group) => group.length <= 2);
  const prices = groups.every((group) => /^[0-9]{2,3}0$/.test(group));
  if (!sizes && !prices) return false;

  const values = groups.map(Number);
  const differences = values.slice(1).map((value, index) => value - values[index]);
  return (
    differences.every((difference) => (sizes ? difference > 0 : difference >= 0)) ||
    differences.every((difference) => (sizes ? difference < 0 : difference <= 0))
  );
}

function hasCaptionPhone(text: string): boolean {
  if (
    /\d{8}|(?<!\d)(?:00591|591)(?:[^\p{L}\p{N}]{0,3}\d){8}(?!\d)/u.test(text)
  ) {
    return true;
  }

  for (const [run] of text.matchAll(/\d+(?:[^\p{L}\p{N}]{1,3}\d+)*/gu)) {
    const groups = run.split(/\D+/);
    for (let start = 0; start < groups.length; start++) {
      if (!/^[567]/.test(groups[start])) continue;
      let digits = 0;
      for (let end = start; end < groups.length; end++) {
        digits += groups[end].length;
        if (digits < 8) continue;
        if (digits === 8 && !isSizeOrPriceList(groups.slice(start, end + 1))) {
          return true;
        }
        break;
      }
    }
  }

  let consecutiveDigits = 0;
  for (const [word] of text.matchAll(/[\p{L}\p{N}_]+/gu)) {
    consecutiveDigits =
      Object.hasOwn(NUMBER_WORDS, word) && NUMBER_WORDS[word].length === 1
        ? consecutiveDigits + 1
        : 0;
    if (consecutiveDigits === 8) return true;
  }
  return false;
}

export function captionProblem(text: string): 'PHONE' | 'LINK' | 'WORD' | null {
  const normalized = text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '');
  if (
    /https?:\/\/|(?<![\p{L}\p{N}_])www\./u.test(normalized) ||
    /[\p{L}\p{N}](?:\s*\.\s*|\s+punto\s+)(?:com|net|org|bo|info|biz)(?![\p{L}\p{N}_])/u.test(
      normalized,
    ) ||
    /(?<![\p{L}\p{N}_])wa[^\p{L}\p{N}]+me(?![\p{L}\p{N}_])/u.test(normalized)
  ) {
    return 'LINK';
  }
  if (hasCaptionPhone(normalized)) return 'PHONE';
  if (captionWord.test(normalized)) return 'WORD';
  return null;
}

/**
 * Defensa en profundidad contra XSS almacenado: quita tags HTML, recorta
 * espacios y aplica un tope de longitud como respaldo del límite ya
 * impuesto por el DTO (@MaxLength).
 */
export function sanitizeText(content: string, maxLength = 1000): string {
  return content.replace(/<[^>]*>/g, '').trim().slice(0, maxLength);
}
