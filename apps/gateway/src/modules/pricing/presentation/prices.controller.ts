import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { openAiErrors } from '@portunus/common';
import { ZodValidationPipe } from '../../../zod-validation.pipe';
import { ListPriceHistoryUseCase } from '../application/list-price-history.use-case';
import { RegisterPriceUseCase } from '../application/register-price.use-case';
import { PriceStartTakenError } from '../domain/price-start-taken.error';
import { PriceStartsInThePastError } from '../domain/price-starts-in-the-past.error';
import { UnknownPriceProviderError } from '../domain/unknown-price-provider.error';
import { type ListPricesQuery, listPricesQuerySchema } from './list-prices.query';
import {
  type PriceListResponse,
  type PriceResponse,
  toPriceListResponse,
  toPriceResponse,
} from './price.response';
import { type RegisterPriceRequest, registerPriceRequestSchema } from './register-price.request';

const NOT_YET_SUPERSEDED = null;
const PRICE_STARTS_IN_THE_PAST_MESSAGE =
  'valid_from must not be in the past: a past start would rewrite the cost of past requests.';
const VALID_FROM_PARAM = 'valid_from';
const UNKNOWN_PROVIDER_MESSAGE = 'No provider exists with this slug.';
const PROVIDER_PARAM = 'provider';
const PRICE_START_TAKEN_MESSAGE = 'This model already has a price starting at this instant.';

function toHttpError(error: unknown): unknown {
  if (error instanceof PriceStartsInThePastError) {
    return openAiErrors.badRequest(PRICE_STARTS_IN_THE_PAST_MESSAGE, VALID_FROM_PARAM);
  }
  if (error instanceof UnknownPriceProviderError) {
    return openAiErrors.badRequest(UNKNOWN_PROVIDER_MESSAGE, PROVIDER_PARAM);
  }
  if (error instanceof PriceStartTakenError) {
    return openAiErrors.conflict(PRICE_START_TAKEN_MESSAGE);
  }
  return error;
}

@Controller('admin/prices')
export class PricesController {
  constructor(
    private readonly registerPrice: RegisterPriceUseCase,
    private readonly listPriceHistory: ListPriceHistoryUseCase,
  ) {}

  @Post()
  async register(
    @Body(new ZodValidationPipe(registerPriceRequestSchema)) request: RegisterPriceRequest,
  ): Promise<PriceResponse> {
    try {
      const registered = await this.registerPrice.execute({
        provider: request.provider,
        model: request.model,
        inputPerMillionTokens: request.input_usd_per_1m,
        outputPerMillionTokens: request.output_usd_per_1m,
        validFrom: request.valid_from,
      });
      return toPriceResponse(registered, NOT_YET_SUPERSEDED);
    } catch (error) {
      throw toHttpError(error);
    }
  }

  @Get()
  async list(
    @Query(new ZodValidationPipe(listPricesQuerySchema)) query: ListPricesQuery,
  ): Promise<PriceListResponse> {
    return toPriceListResponse(await this.listPriceHistory.execute(query.provider, query.model));
  }
}
