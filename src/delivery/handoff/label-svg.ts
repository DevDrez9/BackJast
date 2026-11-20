import * as QRCode from 'qrcode';
import { contrastText } from '../delivery-zones/zone.util';

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const clip = (v: string, max: number) => (v.length > max ? `${v.slice(0, max - 1)}…` : v);

export interface LabelSvgInput {
  code: string;
  zone: { code: string; name: string; color: string } | null;
  lines: string[];
  shortId: string;
}

/**
 * Etiqueta imprimible (SVG 300×440): franja superior con el COLOR y el código
 * de la zona de entrega (el depósito ordena por color), QR en negro sobre
 * blanco (el color no va dentro del QR para no perder lectura) y los datos del
 * paquete sin datos del comprador.
 */
export async function buildLabelSvg(input: LabelSvgInput): Promise<string> {
  const qr = await QRCode.toString(input.code, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 });
  const qrSvg = qr.replace(/^<\?xml[^>]*>\s*/, '').replace('<svg ', '<svg x="30" y="78" width="240" height="240" ');
  const color = input.zone?.color ?? '#9E9E9E';
  const text = contrastText(color);
  const zoneCode = input.zone ? input.zone.code : 'SIN ZONA';
  const zoneName = input.zone ? clip(input.zone.name, 28) : 'Prioritario / sin zona';
  const lines = input.lines.slice(0, 4).map(
    (l, i) => `<text x="150" y="${346 + i * 18}" font-family="Arial, sans-serif" font-size="13" text-anchor="middle" fill="#111">${esc(clip(l, 40))}</text>`,
  );
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="440" viewBox="0 0 300 440">',
    '<rect width="300" height="440" fill="#FFFFFF" stroke="#000" stroke-width="2"/>',
    `<rect x="1" y="1" width="298" height="66" fill="${esc(color)}"/>`,
    `<text x="150" y="38" font-family="Arial, sans-serif" font-size="30" font-weight="700" text-anchor="middle" fill="${text}">${esc(zoneCode)}</text>`,
    `<text x="150" y="58" font-family="Arial, sans-serif" font-size="13" text-anchor="middle" fill="${text}">${esc(zoneName)}</text>`,
    qrSvg,
    ...lines,
    `<rect x="1" y="414" width="298" height="25" fill="${esc(color)}"/>`,
    `<text x="150" y="432" font-family="monospace" font-size="13" text-anchor="middle" fill="${text}">#${esc(input.shortId)}</text>`,
    '</svg>',
  ].join('');
}
