export type TopLiker = {
  userId: string;
  name: string;
  avatarUrl: string | null;
  count: number;
};

// PostgreSQL JSONB cannot represent NUL or unpaired UTF-16 surrogates.
function isJsonbText(value: string): boolean {
  return (
    !value.includes(String.fromCharCode(0)) && !/[\uD800-\uDFFF]/u.test(value)
  );
}

export function parseTopLikers(value: unknown): TopLiker[] | undefined {
  if (!Array.isArray(value) || value.length > 5) return undefined;

  const top: TopLiker[] = [];
  for (const entry of value as unknown[]) {
    if (!entry || typeof entry !== 'object') return undefined;
    const { userId, name, avatarUrl, count } = entry as Record<string, unknown>;
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    if (
      typeof userId !== 'string' ||
      !userId.trim() ||
      userId.length > 64 ||
      !isJsonbText(userId) ||
      !trimmedName ||
      trimmedName.length > 80 ||
      !isJsonbText(trimmedName) ||
      (avatarUrl !== null &&
        (typeof avatarUrl !== 'string' ||
          avatarUrl.length > 500 ||
          !isJsonbText(avatarUrl))) ||
      typeof count !== 'number' ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 2147483647
    ) {
      return undefined;
    }
    top.push({ userId, name: trimmedName, avatarUrl, count });
  }
  return top;
}
