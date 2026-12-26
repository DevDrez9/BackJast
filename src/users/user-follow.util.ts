import { Prisma } from '@prisma/client';

export const activeUser = { deletedAt: null, status: 'ACTIVE' } as const;
export const activeStore = { deletedAt: null } as const;
export const withoutStore = { sellerProfile: { isNot: activeStore } };

export function unblockedUser(userId: string): Prisma.UserWhereInput {
  return {
    blocksSent: { none: { blockedId: userId } },
    blocksReceived: { none: { blockerId: userId } },
  };
}

export function visibleUser(userId?: string): Prisma.UserWhereInput {
  return { ...activeUser, ...(userId ? unblockedUser(userId) : {}) };
}

export function personFollows(viewerId?: string) {
  return {
    follower: activeUser,
    followed: { ...visibleUser(viewerId), ...withoutStore },
  } satisfies Prisma.UserFollowWhereInput;
}

export function personFollowSelect(viewerId?: string) {
  return viewerId
    ? {
        where: { followerId: viewerId, ...personFollows(viewerId) },
        select: { followerId: true } as const,
      }
    : false;
}

export async function followedPeople(
  db: Pick<Prisma.TransactionClient, 'userFollow'>,
  viewerId: string | undefined,
  authorIds: string[],
) {
  if (!viewerId || !authorIds.length) return new Set<string>();
  const rows = await db.userFollow.findMany({
    where: {
      followerId: viewerId,
      followedId: { in: [...new Set(authorIds)] },
      ...personFollows(viewerId),
    },
    select: { followedId: true },
  });
  return new Set(rows.map(({ followedId }) => followedId));
}
