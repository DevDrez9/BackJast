export const storeCategories = {
  categoryLinks: {
    where: { category: { deletedAt: null } },
    orderBy: { position: 'asc' },
    select: { category: { select: { id: true, name: true } } },
  },
} as const;

export function withCategories<T extends { categoryLinks?: { category: { id: string; name: string } }[] }>({ categoryLinks, ...store }: T) {
  return { ...store, categories: (categoryLinks ?? []).map(link => link.category) };
}
