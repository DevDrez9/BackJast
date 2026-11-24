export function positiveIntegerEnv(value: string | undefined, fallback: number): number {
  const input = value?.trim() ?? '';
  const parsed = Number(input);

  // Node timers overflow above the signed 32-bit maximum.
  return /^\d+$/.test(input) && parsed > 0 && parsed <= 2_147_483_647
    ? parsed
    : fallback;
}
