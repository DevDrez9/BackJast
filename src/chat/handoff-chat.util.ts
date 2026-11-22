import { ChatStage, Prisma } from '@prisma/client';

export async function finishHandoffChat(
  tx: Prisma.TransactionClient,
  order: { id: string; buyerId: string; productId: string; product: { sellerId: string } },
  stage: ChatStage,
) {
  const key = { buyerId: order.buyerId, productId: order.productId, sellerId: order.product.sellerId };
  // Serializa el cambio incluso si este pedido comparte el chat y aún no tiene el vínculo.
  const claim = await tx.chatSession.updateMany({ where: key, data: { updatedAt: new Date() } });
  if (!claim.count) return;
  const session = await tx.chatSession.findUnique({
    where: { buyerId_sellerId_productId: key },
    select: { orderId: true },
  });
  if (session?.orderId !== order.id) return;
  const next = await tx.orderTicket.findFirst({
    where: {
      id: { not: order.id }, buyerId: order.buyerId, productId: order.productId, deletedAt: null,
      fulfillmentMode: 'COORDINATED', deliveryStatus: 'AWAITING_HANDOFF', paymentStatus: 'HELD_IN_ESCROW',
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  await tx.chatSession.updateMany({
    where: { orderId: order.id },
    data: next ? { orderId: next.id, stage: 'POR_CONCRETAR' } : { stage },
  });
}
