/**
 * Acceso a una tienda: su dueño (SellerProfile.userId) o un encargado activo
 * (StoreStaff, rol STORE_MANAGER). Lo usan órdenes, chat y métricas.
 */
export interface StoreAccess {
  sellerId: string;
  role: 'OWNER' | 'STAFF';
  /** El dueño siempre puede; el encargado solo si se lo habilitaron. */
  canPrepareOrders: boolean;
}

type PrismaLike = {
  sellerProfile: { findUnique: (args: any) => Promise<any> };
  storeStaff: { findUnique: (args: any) => Promise<any> };
};

/** Tienda que administra el usuario (como dueño o encargado), o null. */
export async function findStoreForUser(prisma: PrismaLike, userId: string): Promise<StoreAccess | null> {
  const seller = await prisma.sellerProfile.findUnique({ where: { userId } });
  if (seller && !seller.deletedAt) return { sellerId: seller.id, role: 'OWNER', canPrepareOrders: true };

  const staff = await prisma.storeStaff.findUnique({ where: { userId }, include: { seller: true } });
  if (staff && staff.isActive && !staff.seller?.deletedAt) {
    return { sellerId: staff.sellerId, role: 'STAFF', canPrepareOrders: !!staff.canPrepareOrders };
  }
  return null;
}

/** Acceso del usuario a una tienda concreta, o null si no tiene. */
export async function getStoreAccess(prisma: PrismaLike, userId: string, sellerId: string): Promise<StoreAccess | null> {
  const access = await findStoreForUser(prisma, userId);
  return access && access.sellerId === sellerId ? access : null;
}
