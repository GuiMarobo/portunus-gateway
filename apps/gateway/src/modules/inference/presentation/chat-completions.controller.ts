import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { CurrentRequestId } from '../../../request-id.decorator';
import { ZodValidationPipe } from '../../../zod-validation.pipe';
import type { AuthenticatedTenant } from '../../auth/domain/authenticated-tenant';
import { CurrentTenant } from '../../auth/presentation/current-tenant.decorator';
import { ProviderError } from '../../providers/domain/provider.error';
import { CompleteChatUseCase } from '../application/complete-chat.use-case';
import {
  type ChatCompletionRequest,
  chatCompletionRequestSchema,
  toChatRequest,
} from './chat-completion.request';
import { type ChatCompletionResponse, toChatCompletionResponse } from './chat-completion.response';
import { toProviderFailureError } from './provider-failure.response';

@Controller('v1/chat/completions')
export class ChatCompletionsController {
  constructor(private readonly completeChat: CompleteChatUseCase) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async create(
    @Body(new ZodValidationPipe(chatCompletionRequestSchema)) body: ChatCompletionRequest,
    @CurrentTenant() tenant: AuthenticatedTenant,
    @CurrentRequestId() requestId: string,
  ): Promise<ChatCompletionResponse> {
    try {
      const completion = await this.completeChat.execute({
        tenant,
        requestId,
        request: toChatRequest(body),
        signal: new AbortController().signal,
      });
      return toChatCompletionResponse(completion);
    } catch (error) {
      throw error instanceof ProviderError ? toProviderFailureError(error) : error;
    }
  }
}
