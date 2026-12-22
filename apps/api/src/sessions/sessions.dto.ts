import { createZodDto } from 'nestjs-zod';

import {
  addSessionItemBodySchema,
  joinTableBodySchema,
  joinTableResultSchema,
  moveSessionItemBodySchema,
  myParticipantSchema,
  sendRoundBodySchema,
  sendRoundResultSchema,
  sessionFeedbackBodySchema,
  sessionFeedbackResultSchema,
  sessionItemParamsSchema,
  sessionItemRemovedResultSchema,
  sessionItemResultSchema,
  sessionParamsSchema,
  sessionParticipantParamsSchema,
  sessionParticipantResultSchema,
  sessionStateSchema,
  sessionViewSchema,
  setItemSharesBodySchema,
  tableWaiterCallBodySchema,
  tableWaiterCallResultSchema,
  updateMyParticipantBodySchema,
  updateSessionItemBodySchema,
  waiterCallBodySchema,
  waiterCallResultSchema,
} from '@radd/shared';

export class JoinTableBodyDto extends createZodDto(joinTableBodySchema) {}
export class JoinTableResultDto extends createZodDto(joinTableResultSchema) {}
export class MyParticipantDto extends createZodDto(myParticipantSchema) {}
export class UpdateMyParticipantBodyDto extends createZodDto(updateMyParticipantBodySchema) {}
export class SessionParamsDto extends createZodDto(sessionParamsSchema) {}
export class SessionParticipantParamsDto extends createZodDto(sessionParticipantParamsSchema) {}
export class SessionParticipantResultDto extends createZodDto(sessionParticipantResultSchema) {}
export class SessionViewDto extends createZodDto(sessionViewSchema) {}
export class SessionStateDto extends createZodDto(sessionStateSchema) {}
export class AddSessionItemBodyDto extends createZodDto(addSessionItemBodySchema) {}
export class UpdateSessionItemBodyDto extends createZodDto(updateSessionItemBodySchema) {}
export class MoveSessionItemBodyDto extends createZodDto(moveSessionItemBodySchema) {}
export class SessionItemParamsDto extends createZodDto(sessionItemParamsSchema) {}
export class SessionItemResultDto extends createZodDto(sessionItemResultSchema) {}
export class SessionItemRemovedResultDto extends createZodDto(sessionItemRemovedResultSchema) {}
export class SetItemSharesBodyDto extends createZodDto(setItemSharesBodySchema) {}
export class SendRoundBodyDto extends createZodDto(sendRoundBodySchema) {}
export class SendRoundResultDto extends createZodDto(sendRoundResultSchema) {}
export class WaiterCallBodyDto extends createZodDto(waiterCallBodySchema) {}
export class WaiterCallResultDto extends createZodDto(waiterCallResultSchema) {}
export class TableWaiterCallBodyDto extends createZodDto(tableWaiterCallBodySchema) {}
export class TableWaiterCallResultDto extends createZodDto(tableWaiterCallResultSchema) {}

// The session's life (P4-T12, ADR-065)
export class SessionFeedbackBodyDto extends createZodDto(sessionFeedbackBodySchema) {}
export class SessionFeedbackResultDto extends createZodDto(sessionFeedbackResultSchema) {}
