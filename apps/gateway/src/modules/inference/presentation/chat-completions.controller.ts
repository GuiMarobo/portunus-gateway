import { Body, Controller, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import { openAiErrors } from '@portunus/common';
import { CurrentRequestId } from '../../../request-id.decorator';
import { ZodValidationPipe } from '../../../zod-validation.pipe';
import type { AuthenticatedTenant } from '../../auth/domain/authenticated-tenant';
import { CurrentTenant } from '../../auth/presentation/current-tenant.decorator';
import { ProviderNotConfiguredError } from '../../providers/domain/provider-not-configured.error';
import { ProviderError } from '../../providers/domain/provider.error';
import { AliasNotFoundError } from '../../routing/domain/alias-not-found.error';
import { CompleteChatUseCase } from '../application/complete-chat.use-case';
import {
  type ChatCompletionRequest,
  chatCompletionRequestSchema,
  toChatRequest,
} from './chat-completion.request';
import { type ChatCompletionResponse, toChatCompletionResponse } from './chat-completion.response';
import { toProviderFailureError } from './provider-failure.response';

const GATEWAY_PROVIDER_HEADER = 'x-gateway-provider';
const GATEWAY_COST_HEADER = 'x-gateway-cost-usd';

interface HeaderWriter {
  header(name: string, value: string): unknown;
}

function toHttpError(error: unknown, requestedModel: string): unknown {
  if (error instanceof AliasNotFoundError) {
    return openAiErrors.modelNotFound(requestedModel);
  }
  if (error instanceof ProviderNotConfiguredError) {
    return openAiErrors.providerError({ cause: error });
  }
  if (error instanceof ProviderError) {
    return toProviderFailureError(error);
  }
  return error;
}

@Controller('v1/chat/completions')
export class ChatCompletionsController {
  constructor(private readonly completeChat: CompleteChatUseCase) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async create(
    @Body(new ZodValidationPipe(chatCompletionRequestSchema)) body: ChatCompletionRequest,
    @CurrentTenant() tenant: AuthenticatedTenant,
    @CurrentRequestId() requestId: string,
    @Res({ passthrough: true }) reply: HeaderWriter,
  ): Promise<ChatCompletionResponse> {
    try {
      const completion = await this.completeChat.execute({
        tenant,
        requestId,
        request: toChatRequest(body),
        signal: new AbortController().signal,
      });
      reply.header(GATEWAY_PROVIDER_HEADER, completion.provider);
      if (completion.cost !== undefined) {
        reply.header(GATEWAY_COST_HEADER, completion.cost.toDollars());
      }
      return toChatCompletionResponse(completion);
    } catch (error) {
      throw toHttpError(error, body.model);
    }
  }
}
