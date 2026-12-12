import { createZodDto } from 'nestjs-zod';

import { menuEventBatchResultSchema, menuEventBatchSchema } from '@radd/shared';

export class MenuEventBatchDto extends createZodDto(menuEventBatchSchema) {}
export class MenuEventBatchResultDto extends createZodDto(menuEventBatchResultSchema) {}
