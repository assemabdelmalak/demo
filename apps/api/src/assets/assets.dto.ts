import { createZodDto } from 'nestjs-zod';

import {
  assetParamsSchema,
  assetSchema,
  presignAssetSchema,
  presignedUploadSchema,
} from '@radd/shared';

// Nest wrappers around the shared schemas in packages/shared/src/dto (one schema per DTO).
export class PresignAssetDto extends createZodDto(presignAssetSchema) {}
export class PresignedUploadDto extends createZodDto(presignedUploadSchema) {}
export class AssetParamsDto extends createZodDto(assetParamsSchema) {}
export class AssetDto extends createZodDto(assetSchema) {}
