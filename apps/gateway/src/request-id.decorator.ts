import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

interface IdentifiedRequest {
  readonly id: string;
}

export const CurrentRequestId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string =>
    context.switchToHttp().getRequest<IdentifiedRequest>().id,
);
