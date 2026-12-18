import { Prisma } from '@prisma/client';

// El bloqueo precede al conteo para ver los cambios de otras transacciones ya confirmadas.
// Las suspensiones conservan los vínculos. Solo la baja de la cuenta los elimina.
export async function recountFollowers(tx: Prisma.TransactionClient, sellerId: string) {
  await tx.$queryRaw`SELECT id FROM "SellerProfile" WHERE id = ${sellerId} FOR NO KEY UPDATE`;
  const followersCount = await tx.storeFollow.count({ where: { sellerId, user: { deletedAt: null } } });
  await tx.sellerProfile.updateMany({
    where: { id: sellerId, followersCount: { not: followersCount } }, data: { followersCount },
  });
  return followersCount;
}
