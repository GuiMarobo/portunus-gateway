export const RANDOM_SOURCE = Symbol('RandomSource');

export interface RandomSource {
  bytes(size: number): Uint8Array;
}
