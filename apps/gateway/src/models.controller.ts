import { Controller, Get } from '@nestjs/common';

interface ModelResponse {
  readonly id: string;
  readonly object: 'model';
  readonly created: number;
  readonly owned_by: string;
}

interface ModelListResponse {
  readonly object: 'list';
  readonly data: readonly ModelResponse[];
}

@Controller('v1/models')
export class ModelsController {
  @Get()
  list(): ModelListResponse {
    return { object: 'list', data: [] };
  }
}
