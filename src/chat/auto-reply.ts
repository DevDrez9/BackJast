/**
 * Texto de la respuesta automática que recibe el comprador al abrir una
 * conversación sobre un producto. Función pura (fácil de testear).
 */
export interface AutoReplyInput {
  product: {
    title: string;
    price: any;
    stockAvailable: number;
    measurements: any;
    seller: { storeName: string; autoReplyTemplate: string | null };
  };
  offer: { discountType: string; discountValue: any } | null;
  /** priorityTotal: costo con delivery prioritario (null si no aplica en esa ruta). */
  delivery: { city: string; total: string; isIntercity: boolean; estimatedDays: number; priorityTotal?: string | null } | null;
}

export const DEFAULT_AUTO_REPLY_CLOSING = 'Un encargado de la tienda te responderá en breve.';

function money(n: number) {
  return `Bs ${n.toFixed(2)}`;
}

function effectivePrice(price: number, offer: AutoReplyInput['offer']): number {
  if (!offer) return price;
  const v = Number(offer.discountValue);
  const p = offer.discountType === 'PERCENTAGE' ? price - price * (v / 100) : price - v;
  return Math.max(p, 1);
}

export function buildAutoReplyText({ product, offer, delivery }: AutoReplyInput): string {
  const base = Number(product.price);
  const final = effectivePrice(base, offer);
  const lines: string[] = [];

  lines.push(`¡Hola! Gracias por tu interés en "${product.title}" de ${product.seller.storeName}.`);
  lines.push(final < base ? `• Precio: ${money(final)} (antes ${money(base)})` : `• Precio: ${money(base)}`);
  lines.push(product.stockAvailable > 0 ? `• Disponibles: ${product.stockAvailable}` : '• Sin stock por el momento');

  const sizes = product.measurements?.sizes as Record<string, Record<string, number>> | undefined;
  if (sizes && Object.keys(sizes).length) {
    lines.push('• Tallas y medidas (cm):');
    for (const [size, m] of Object.entries(sizes)) {
      const detail = Object.entries(m).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ');
      lines.push(`  - ${size}: ${detail}`);
    }
  }

  if (delivery) {
    lines.push(
      delivery.isIntercity
        ? `• Envío a ${delivery.city}: ${money(Number(delivery.total))} (desde otra ciudad, ~${delivery.estimatedDays} día(s))`
        : `• Envío a ${delivery.city}: ${money(Number(delivery.total))}${
            delivery.priorityTotal ? ` (prioritario: ${money(Number(delivery.priorityTotal))})` : ''
          }`,
    );
  }

  const template = product.seller.autoReplyTemplate?.trim();
  const closing = template
    ? template
        .replace(/\{tienda\}/g, product.seller.storeName)
        .replace(/\{producto\}/g, product.title)
        .replace(/\{precio\}/g, money(final))
    : DEFAULT_AUTO_REPLY_CLOSING;
  lines.push('', closing);

  return lines.join('\n');
}
