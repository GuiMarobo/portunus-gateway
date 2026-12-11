import { Body, Controller, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import { CurrentRequestId } from '../../../request-id.decorator';
import { ZodValidationPipe } from '../../../zod-validation.pipe';
import type { AuthenticatedTenant } from '../../auth/domain/authenticated-tenant';
import { CurrentTenant } from '../../auth/presentation/current-tenant.decorator';
import { CreateEmbeddingsUseCase } from '../application/create-embeddings.use-case';
import {
  type EmbeddingsRequestBody,
  embeddingsRequestSchema,
  toEmbeddingsRequest,
} from './embeddings.request';
import { type EmbeddingsResponse, toEmbeddingsResponse } from './embeddings.response';
import { type HeaderWriter, toInferenceHttpError, writeGatewayHeaders } from './inference-http';

@Controller('v1/embeddings')
export class EmbeddingsController {
  constructor(private readonly createEmbeddings: CreateEmbeddingsUseCase) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async create(
    @Body(new ZodValidationPipe(embeddingsRequestSchema)) body: EmbeddingsRequestBody,
    @CurrentTenant() tenant: AuthenticatedTenant,
    @CurrentRequestId() requestId: string,
    @Res({ passthrough: true }) reply: HeaderWriter,
  ): Promise<EmbeddingsResponse> {
    try {
      const list = await this.createEmbeddings.execute({
        tenant,
        requestId,
        request: toEmbeddingsRequest(body),
        signal: new AbortController().signal,
      });
      writeGatewayHeaders(reply, list);
      return toEmbeddingsResponse(list);
    } catch (error) {
      throw toInferenceHttpError(error, body.model);
    }
  }
}
