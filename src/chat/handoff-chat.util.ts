import { ChatStage, Prisma } from '@prisma/client';

export function finishHandoffChat(tx: Prisma.TransactionClient, order: { id: string }, stage: ChatStage) {
  return tx.chatSession.updateMany({ where: { orderId: order.id }, data: { stage } });
}
