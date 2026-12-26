export function rotationSeed(): string {
  return Math.floor(Math.random() * 36 ** 10).toString(36).padStart(10, '0');
}

function unitHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash = Math.imul(hash ^ value.charCodeAt(i), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (((hash ^ (hash >>> 16)) >>> 0) + 0.5) / 2 ** 32;
}

export function weightedShuffle<T extends { id: string }>(
  rows: readonly T[], seed: string, weight: (row: T) => number,
): T[] {
  return rows
    .map(row => ({ row, key: unitHash(`${seed}:${row.id}`) ** (1 / weight(row)) }))
    .sort((a, b) => b.key - a.key || (a.row.id < b.row.id ? -1 : Number(a.row.id > b.row.id)))
    .map(({ row }) => row);
}

export function spreadBySeller<T extends { sellerId: string }>(rows: readonly T[], max = 2): T[] {
  const result: T[] = [];
  const pending: T[] = [];
  let head = 0;
  let sellerId: string | undefined;
  let streak = 0;

  for (const row of rows) {
    if (row.sellerId === sellerId) {
      if (streak >= max) pending.push(row);
      else {
        result.push(row);
        streak++;
      }
      continue;
    }

    result.push(row);
    sellerId = row.sellerId;
    streak = 1;
    // Una tienda distinta permite recuperar las filas aplazadas.
    if (head < pending.length) {
      sellerId = pending[head].sellerId;
      streak = 0;
      while (head < pending.length && streak < max) {
        result.push(pending[head++]);
        streak++;
      }
    }
  }

  return result.concat(pending.slice(head));
}
