import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export const CHAT_USER_BLOCKED = 'No puedes enviar mensajes a este usuario';

export async function assertChatNotBlocked(db: Prisma.TransactionClient, senderId: string, recipientIds: string[]) {
  const block = await db.userBlock.findFirst({
    where: {
      OR: [
        { blockerId: senderId, blockedId: { in: recipientIds } },
        { blockedId: senderId, blockerId: { in: recipientIds } },
      ],
    },
    select: { id: true },
  });
  if (block) throw new ForbiddenException(CHAT_USER_BLOCKED);
}
