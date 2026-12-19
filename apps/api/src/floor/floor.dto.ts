import { createZodDto } from 'nestjs-zod';

import {
  decideRoundBodySchema,
  decideRoundResultSchema,
  floorItemParamsSchema,
  liveFloorSchema,
  pendingLineResultSchema,
  roundParamsSchema,
  sessionItemRemovedResultSchema,
  updatePendingLineBodySchema,
} from '@radd/shared';

export class LiveFloorDto extends createZodDto(liveFloorSchema) {}
export class RoundParamsDto extends createZodDto(roundParamsSchema) {}
export class FloorItemParamsDto extends createZodDto(floorItemParamsSchema) {}
export class DecideRoundBodyDto extends createZodDto(decideRoundBodySchema) {}
export class DecideRoundResultDto extends createZodDto(decideRoundResultSchema) {}
export class UpdatePendingLineBodyDto extends createZodDto(updatePendingLineBodySchema) {}
export class PendingLineResultDto extends createZodDto(pendingLineResultSchema) {}
export class PendingLineRemovedResultDto extends createZodDto(sessionItemRemovedResultSchema) {}
