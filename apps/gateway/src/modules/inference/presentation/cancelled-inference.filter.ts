import { Catch, type ExceptionFilter } from '@nestjs/common';
import { InferenceCancelledError } from '../domain/inference-cancelled.error';

@Catch(InferenceCancelledError)
export class CancelledInferenceFilter implements ExceptionFilter<InferenceCancelledError> {
  catch(): void {
    return;
  }
}
