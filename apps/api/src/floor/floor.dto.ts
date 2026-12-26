import { createZodDto } from 'nestjs-zod';

import {
  closeSessionBodySchema,
  closeSessionResultSchema,
  decideRoundBodySchema,
  decideRoundResultSchema,
  floorItemParamsSchema,
  liveFloorSchema,
  pendingLineResultSchema,
  roundParamsSchema,
  sessionItemRemovedResultSchema,
  staffAddGuestBodySchema,
  staffAddItemBodySchema,
  staffAddItemResultSchema,
  staffMenuSchema,
  staffSessionParamsSchema,
  staffSessionParticipantParamsSchema,
  staffTableDetailSchema,
  staffWaiterCallResultSchema,
  transferSessionBodySchema,
  transferSessionResultSchema,
  updatePendingLineBodySchema,
  voidItemBodySchema,
  waiterCallParamsSchema,
} from '@radd/shared';

export class LiveFloorDto extends createZodDto(liveFloorSchema) {}
export class RoundParamsDto extends createZodDto(roundParamsSchema) {}
export class FloorItemParamsDto extends createZodDto(floorItemParamsSchema) {}
export class DecideRoundBodyDto extends createZodDto(decideRoundBodySchema) {}
export class DecideRoundResultDto extends createZodDto(decideRoundResultSchema) {}
export class UpdatePendingLineBodyDto extends createZodDto(updatePendingLineBodySchema) {}
export class PendingLineResultDto extends createZodDto(pendingLineResultSchema) {}
export class PendingLineRemovedResultDto extends createZodDto(sessionItemRemovedResultSchema) {}

// Table detail (P4-T09.b, ADR-064)
export class StaffSessionParamsDto extends createZodDto(staffSessionParamsSchema) {}
export class StaffTableDetailDto extends createZodDto(staffTableDetailSchema) {}
export class StaffMenuDto extends createZodDto(staffMenuSchema) {}
export class StaffAddGuestBodyDto extends createZodDto(staffAddGuestBodySchema) {}
export class StaffAddItemBodyDto extends createZodDto(staffAddItemBodySchema) {}
export class StaffAddItemResultDto extends createZodDto(staffAddItemResultSchema) {}
export class VoidItemBodyDto extends createZodDto(voidItemBodySchema) {}
export class TransferSessionBodyDto extends createZodDto(transferSessionBodySchema) {}
export class TransferSessionResultDto extends createZodDto(transferSessionResultSchema) {}

// Waiter calls (P4-T11, ADR-065)
export class WaiterCallParamsDto extends createZodDto(waiterCallParamsSchema) {}
export class StaffWaiterCallResultDto extends createZodDto(staffWaiterCallResultSchema) {}

// The session's life (P4-T12, ADR-065)
export class StaffSessionParticipantParamsDto extends createZodDto(
  staffSessionParticipantParamsSchema,
) {}
export class CloseSessionBodyDto extends createZodDto(closeSessionBodySchema) {}
export class CloseSessionResultDto extends createZodDto(closeSessionResultSchema) {}
