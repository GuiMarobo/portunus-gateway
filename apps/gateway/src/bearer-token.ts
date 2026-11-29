const BEARER_AUTHORIZATION = /^Bearer +(\S+)$/i;

export function bearerTokenOf(authorization: string | undefined): string | undefined {
  return authorization?.match(BEARER_AUTHORIZATION)?.[1];
}
