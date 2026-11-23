import { Prisma } from '@prisma/client';

export const saleOfferInclude = {
  product: { select: { id: true, title: true, imageUrls: true } },
  variant: { select: { id: true, size: true, color: true, sku: true } },
} satisfies Prisma.SaleOfferInclude;

export const activeSaleOffer = () => ({
  where: {
    OR: [
      { status: 'PENDING', expiresAt: { gt: new Date() } },
      { status: 'PAYING', order: { paymentIntent: { status: 'AWAITING_PAYMENT', qrExpiresAt: { gt: new Date() } } } },
    ],
  },
  include: saleOfferInclude,
  orderBy: { createdAt: 'desc' },
  take: 1,
} satisfies Prisma.SaleOfferFindManyArgs);

export function saleOfferView(offer: Prisma.SaleOfferGetPayload<{ include: typeof saleOfferInclude }>) {
  const { id, chatSessionId, productId, product, variantId, variant, quantity, unitPrice, serviceFeeAmount, totalAmount, status, expiresAt, orderId, createdAt } = offer;
  return {
    id, chatSessionId, productId,
    product: { id: product.id, title: product.title, imageUrl: product.imageUrls[0] ?? null },
    variantId,
    variant: variant ? { id: variant.id, label: [variant.size, variant.color].filter(Boolean).join(' · ') || variant.sku || 'Variante' } : null,
    size: offer.size ?? variant?.size ?? null,
    quantity, unitPrice: unitPrice.toFixed(2), subtotal: unitPrice.mul(quantity).toFixed(2),
    serviceFeeAmount: serviceFeeAmount.toFixed(2), totalAmount: totalAmount.toFixed(2),
    status, expiresAt, orderId, createdAt,
  };
}
