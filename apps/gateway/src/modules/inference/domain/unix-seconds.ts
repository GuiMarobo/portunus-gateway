const MILLISECONDS_PER_SECOND = 1000;

export function unixSeconds(instant: Date): number {
  return Math.floor(instant.getTime() / MILLISECONDS_PER_SECOND);
}
