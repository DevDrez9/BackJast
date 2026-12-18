import { ChatStage, Prisma } from '@prisma/client';
import { activeSaleOffer } from './sale-offer.view';

export const activeChatStage = { in: [ChatStage.CONSULTA_NUEVA, ChatStage.POR_CONCRETAR] };

export const chatParticipants = {
  buyer: { select: { userId: true, user: { select: { displayName: true, profilePictureUrl: true } } } },
  seller: { select: { userId: true, storeName: true, logoUrl: true } },
} satisfies Prisma.ChatSessionInclude;

export const messageParticipants = { chatSession: { select: chatParticipants } } satisfies Prisma.MessageInclude;

type ChatKey = { buyerId: string; sellerId: string; productId: string };

export async function findActiveChat(tx: Prisma.TransactionClient, key: ChatKey, include?: typeof chatParticipants) {
  const where = { ...key, stage: activeChatStage };
  const session = await tx.chatSession.findFirst({ where, include });
  if (!session?.orderId) return session;

  const linked = { ...where, id: session.id, orderId: session.orderId };
  const disputed = await tx.chatSession.updateMany({
    where: { ...linked, order: { paymentStatus: 'DISPUTED' } },
    data: { stage: 'CERRADO_DISPUTA' },
  });
  if (disputed.count) return null;

  const unpaid = { status: { in: ['EXPIRED', 'CANCELLED'] } } satisfies Prisma.PaymentIntentWhereInput;
  const concluded = await tx.chatSession.updateMany({
    where: {
      ...linked,
      OR: [
        { order: { paymentStatus: 'RELEASED_TO_SELLER', deliveryStatus: 'DELIVERED' } },
        { order: { paymentStatus: 'REFUNDED', paymentIntent: { isNot: unpaid } } },
        {
          order: { paymentStatus: { in: ['AWAITING_QR', 'REFUNDED'] }, paymentIntent: unpaid },
          saleOffers: { none: activeSaleOffer().where },
        },
      ],
    },
    data: { stage: 'VENTA_CONCLUIDA' },
  });
  if (concluded.count) return null;
  const resolved = await tx.supportTicket.findFirst({
    where: {
      entityType: 'ORDER', relatedEntityId: session.orderId, status: 'RESOLVED', deletedAt: null,
      resolutionAction: { in: ['RELEASE_TO_SELLER', 'PARTIAL_REFUND'] },
    },
    select: { id: true },
  });
  if (resolved) {
    const closed = await tx.chatSession.updateMany({
      where: { ...linked, order: { paymentStatus: { in: ['HELD_IN_ESCROW', 'PROCESSING_PAYOUT', 'RELEASED_TO_SELLER'] } } },
      data: { stage: 'VENTA_CONCLUIDA' },
    });
    if (closed.count) return null;
  }
  return tx.chatSession.findFirst({ where, include });
}
