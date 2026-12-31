// Filtro compartido de enlaces y correos para reseñas y videos.
const BANNED_WORDS = ['mierda', 'puta', 'carajo', 'imbecil', 'estupido'];
// Sin "https://" ni "/" solo cuenta una terminación conocida: "Hola.cuanto cuesta"
// (punto sin espacio) no es un enlace.
const CONTACT = /(?<![\p{L}\p{N}_@-])(?:[\p{L}\p{N}_.+%-]+@(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,63}|(?:[a-z][a-z\d+.-]*:\/\/|\/\/|www\.)[^\s<>"'(),;]+|(?:[\p{L}\p{N}-]+\.)+(?:(?:xn--[a-z\d-]+|com|net|org|bo|info|biz|me|ly|dev|app|link|shop|store|site|online|xyz|io|co|tv|gg|gl)(?![\p{L}\p{N}_-])(?::\d+)?(?:[/?#@][^\s<>"'(),;]*)?|[\p{L}]{2,63}\/[^\s<>"'(),;]*))/giu;
const SPACED_DOMAIN = /[\p{L}\p{N}]+(?:(?:\s+\.\s*|\s+punto\s+)(?:com|net|org|bo|info|biz)|\.\s+(?:com|net|org|bo|biz))(?![\p{L}\p{N}_])/giu;
const ACCENTED_LETTERS: Record<string, string> = { a: '[aá]', e: '[eé]', i: '[ií]', o: '[oó]', u: '[uúü]' };
const offensiveWord = new RegExp(
  '(?<![\\p{L}\\p{N}_])(?:' + BANNED_WORDS.map((word) =>
    word.split('').map((letter) => ACCENTED_LETTERS[letter] ?? letter).join('[^\\p{L}\\p{N}]*'),
  ).join('|') + ')(?:[^\\p{L}\\p{N}]*(?:e[^\\p{L}\\p{N}]*)?s)?(?![\\p{L}\\p{N}_])',
  'giu',
);

function isWhatsappLink(value: string): boolean {
  const link = value.replace(/\.+$/, '');
  const url = URL.parse(/^[a-z][a-z\d+.-]*:\/\//i.test(link) ? link : 'https://' + link.replace(/^\/\//, ''));
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return false;
  return url.hostname === 'wa.me' || url.hostname === 'whatsapp.com' || url.hostname.endsWith('.whatsapp.com');
}

export function isTextFlagged(content: string): boolean {
  const text = content.normalize('NFKD').replace(/\p{M}/gu, '');
  // Retirar solo los enlaces permitidos antes de aplicar la regla de dominios colapsados.
  let blocked = false;
  const remaining = text.replace(CONTACT, (match) => {
    if (isWhatsappLink(match)) return ' ';
    blocked = true;
    return match;
  });
  const collapsed = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const linkText = remaining.toLowerCase().replace(/[^a-z0-9]/g, '');
  return blocked || remaining.search(SPACED_DOMAIN) >= 0
    || BANNED_WORDS.some((word) => collapsed.includes(word))
    || /[a-z0-9]{2,}(com|net|org|info|biz)$/.test(linkText);
}

export function captionProblem(text: string): 'LINK' | 'WORD' | null {
  const normalized = text.normalize('NFKD').replace(/\p{M}/gu, '');
  if (normalized.search(offensiveWord) >= 0) return 'WORD';
  if ([...normalized.matchAll(CONTACT)].some(([match]) => !isWhatsappLink(match))
    || normalized.search(SPACED_DOMAIN) >= 0) return 'LINK';
  return null;
}

/** Quita tags HTML, recorta espacios y aplica un tope de longitud. */
export function sanitizeText(content: string, maxLength = 1000): string {
  return content.replace(/<[^>]*>/g, '').trim().slice(0, maxLength);
}
