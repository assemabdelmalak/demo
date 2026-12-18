import { createZodDto } from 'nestjs-zod';

import {
  joinTableBodySchema,
  joinTableResultSchema,
  myParticipantSchema,
  sessionParamsSchema,
  sessionParticipantParamsSchema,
  sessionParticipantResultSchema,
  sessionStateSchema,
  sessionViewSchema,
  updateMyParticipantBodySchema,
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
