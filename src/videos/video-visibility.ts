import { Prisma } from '@prisma/client';
import { isSellerIdentityRequired } from '../config/app-settings';
import { queryPausedStores } from '../plans/store-availability';
import { PrismaService } from '../prisma/prisma.service';
import { avatarSelect } from '../lives/live-avatar';
import { visibleUser } from '../users/user-follow.util';
export { unblockedUser, visibleUser } from '../users/user-follow.util';

export const videoAuthorSelect = {
  id: true,
  displayName: true,
  email: true,
  ...avatarSelect,
};
export const officialVideoName = 'Jast';

export async function visibleSeller(db: PrismaService, userId?: string) {
  const [paused, kyc] = await Promise.all([
    queryPausedStores(db),
    isSellerIdentityRequired(db),
  ]);
  return {
    deletedAt: null,
    id: { notIn: paused.map((x) => x.id) },
    ...(kyc ? { kycStatus: 'APPROVED' as const } : {}),
    user: visibleUser(userId),
  };
}

export const ready = () => ({
  deletedAt: null,
  status: 'READY' as const,
  expiresAt: { gt: new Date() },
});

export const sellerVideo = (seller: Prisma.SellerProfileWhereInput) =>
  ({ authorType: 'SELLER', seller }) satisfies Prisma.StoreVideoWhereInput;

export const otherVideos = (userId?: string) =>
  [
    { authorType: 'BUYER', author: visibleUser(userId) },
    { authorType: 'ADMIN' },
  ] satisfies Prisma.StoreVideoWhereInput[];

export function visibleVideos(
  seller: Prisma.SellerProfileWhereInput,
  userId?: string,
  all = true,
) {
  return all
    ? { OR: [sellerVideo(seller), ...otherVideos(userId)] }
    : sellerVideo(seller);
}
