export const avatarSelect = { profilePictureUrl: true } as const;

export function viewerAvatar(user?: { profilePictureUrl: string | null } | null) {
  return user?.profilePictureUrl || null;
}
