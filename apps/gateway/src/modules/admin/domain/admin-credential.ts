import { createHash, timingSafeEqual } from 'node:crypto';

const DIGEST_ALGORITHM = 'sha256';

function digestOf(value: string): Buffer {
  return createHash(DIGEST_ALGORITHM).update(value).digest();
}

export class AdminCredential {
  private readonly expectedDigest: Buffer;

  constructor(configuredKey: string) {
    this.expectedDigest = digestOf(configuredKey);
  }

  matches(presentedKey: string): boolean {
    return timingSafeEqual(digestOf(presentedKey), this.expectedDigest);
  }
}
