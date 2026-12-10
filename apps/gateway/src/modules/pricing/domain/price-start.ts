export function startsInThePast(validFrom: Date, now: Date): boolean {
  return validFrom.getTime() < now.getTime();
}
