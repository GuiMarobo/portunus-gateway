import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { openAiErrors } from '@portunus/common';
import type { IncomingHttpHeaders } from 'node:http';
import { AdminCredential } from '../domain/admin-credential';
import { bearerTokenOf } from '../../../bearer-token';

interface RoutedRequest {
  readonly headers: IncomingHttpHeaders;
  readonly routeOptions: { readonly url?: string };
}

const ADMIN_ROUTE_SEGMENT = 'admin';
const PATH_SEPARATOR = '/';
const INVALID_ADMIN_CREDENTIAL_MESSAGE =
  'Missing or invalid admin credential. Send it as Authorization: Bearer <admin key>.';

function isAdminRoute(routeUrl: string | undefined): boolean {
  return routeUrl?.split(PATH_SEPARATOR)[1] === ADMIN_ROUTE_SEGMENT;
}

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly credential: AdminCredential) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RoutedRequest>();
    if (!isAdminRoute(request.routeOptions.url)) {
      return true;
    }
    const presentedKey = bearerTokenOf(request.headers.authorization);
    if (presentedKey === undefined || !this.credential.matches(presentedKey)) {
      throw openAiErrors.invalidApiKey(INVALID_ADMIN_CREDENTIAL_MESSAGE);
    }
    return true;
  }
}
