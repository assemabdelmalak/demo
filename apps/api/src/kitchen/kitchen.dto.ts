import { createZodDto } from 'nestjs-zod';

import {
  bumpRoundBodySchema,
  bumpRoundResultSchema,
  floorItemParamsSchema,
  kitchenBoardSchema,
  kitchenLineResultSchema,
  kitchenQuerySchema,
  kitchenStatusBodySchema,
  roundParamsSchema,
} from '@radd/shared';

// The kitchen display (P4-T10, ADR-064)
export class KitchenBoardDto extends createZodDto(kitchenBoardSchema) {}
export class KitchenQueryDto extends createZodDto(kitchenQuerySchema) {}
export class KitchenItemParamsDto extends createZodDto(floorItemParamsSchema) {}
export class KitchenRoundParamsDto extends createZodDto(roundParamsSchema) {}
export class KitchenStatusBodyDto extends createZodDto(kitchenStatusBodySchema) {}
export class KitchenLineResultDto extends createZodDto(kitchenLineResultSchema) {}
export class BumpRoundBodyDto extends createZodDto(bumpRoundBodySchema) {}
export class BumpRoundResultDto extends createZodDto(bumpRoundResultSchema) {}
