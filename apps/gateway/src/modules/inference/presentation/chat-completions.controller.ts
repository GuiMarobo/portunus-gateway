import { Body, Controller, HttpCode, HttpStatus, Post, Res, UseFilters } from '@nestjs/common';
import { CurrentRequestId } from '../../../request-id.decorator';
import { ZodValidationPipe } from '../../../zod-validation.pipe';
import type { AuthenticatedTenant } from '../../auth/domain/authenticated-tenant';
import { CurrentTenant } from '../../auth/presentation/current-tenant.decorator';
import { CompleteChatUseCase } from '../application/complete-chat.use-case';
import { StreamChatUseCase } from '../application/stream-chat.use-case';
import type { ChatRequest } from '../domain/chat-request';
import type { InferenceInput } from '../domain/inference-context';
import { CancelledInferenceFilter } from './cancelled-inference.filter';
import {
  type ChatCompletionRequest,
  chatCompletionRequestSchema,
  toChatRequest,
  toChunkFormat,
} from './chat-completion.request';
import type { ChunkFormat } from './chat-completion-chunk.response';
import { type ChatCompletionResponse, toChatCompletionResponse } from './chat-completion.response';
import { type HijackableReply, sendChatStream } from './chat-stream.writer';
import { ClientSignal } from './client-signal.decorator';
import { type HeaderWriter, toInferenceHttpError, writeGatewayHeaders } from './inference-http';

@UseFilters(CancelledInferenceFilter)
@Controller('v1/chat/completions')
export class ChatCompletionsController {
  constructor(
    private readonly completeChat: CompleteChatUseCase,
    private readonly streamChat: StreamChatUseCase,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async create(
    @Body(new ZodValidationPipe(chatCompletionRequestSchema)) body: ChatCompletionRequest,
    @CurrentTenant() tenant: AuthenticatedTenant,
    @CurrentRequestId() requestId: string,
    @ClientSignal() signal: AbortSignal,
    @Res({ passthrough: true }) reply: HeaderWriter & HijackableReply,
  ): Promise<ChatCompletionResponse | undefined> {
    const input = { tenant, requestId, request: toChatRequest(body), signal };
    try {
      if (body.stream === true) {
        await this.answerInStream(input, toChunkFormat(body), reply);
        return undefined;
      }
      return await this.answerAtOnce(input, reply);
    } catch (error) {
      throw toInferenceHttpError(error, body.model);
    }
  }

  private async answerAtOnce(
    input: InferenceInput<ChatRequest>,
    reply: HeaderWriter,
  ): Promise<ChatCompletionResponse> {
    const completion = await this.completeChat.execute(input);
    writeGatewayHeaders(reply, completion);
    return toChatCompletionResponse(completion);
  }

  private async answerInStream(
    input: InferenceInput<ChatRequest>,
    format: ChunkFormat,
    reply: HijackableReply,
  ): Promise<void> {
    await sendChatStream(reply, input.requestId, await this.streamChat.execute(input), format);
  }
}
