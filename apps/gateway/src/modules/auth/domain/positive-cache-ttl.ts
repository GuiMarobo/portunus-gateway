const MILLISECONDS_PER_SECOND = 1_000;

export function positiveCacheTtlSeconds(
  expiresAt: Date | null,
  now: Date,
  maxSeconds: number,
): number {
  if (expiresAt === null) {
    return maxSeconds;
  }
  const secondsToExpiry = Math.ceil(
    (expiresAt.getTime() - now.getTime()) / MILLISECONDS_PER_SECOND,
  );
  return Math.min(maxSeconds, secondsToExpiry);
}
