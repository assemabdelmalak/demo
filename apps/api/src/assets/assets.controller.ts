import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import { type AssetView, type MemberActor, type PresignedUpload } from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { AssetDto, AssetParamsDto, PresignAssetDto, PresignedUploadDto } from './assets.dto';
import { AssetsService } from './assets.service';

@ApiTags('assets')
@Controller('assets')
export class AssetsController {
  constructor(private readonly service: AssetsService) {}

  /**
   * A pending file and a link to upload it to (owner or manager, ADR-040): a PUT of exactly the
   * declared type and size, within 10 minutes. `422 UPLOAD_REJECTED` with a `reason` for a type
   * or size that is not accepted (HEIC included).
   */
  @Post('presign')
  @RequirePermission('assets.manage')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: PresignedUploadDto })
  presign(
    @CurrentActor() actor: MemberActor,
    @Body() body: PresignAssetDto,
  ): Promise<PresignedUpload> {
    return this.service.presign(actor, body);
  }

  /**
   * After the upload: checks the stored file's size and type and queues its processing.
   * `422 UPLOAD_REJECTED` (`not_uploaded`, `size_mismatch`, `type_mismatch`).
   */
  @Post(':id/complete')
  @HttpCode(200)
  @RequirePermission('assets.manage')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: AssetDto })
  complete(
    @CurrentActor() actor: MemberActor,
    @Param() params: AssetParamsDto,
  ): Promise<AssetView> {
    return this.service.complete(actor, params.id);
  }

  /** The file and, once processed, its sizes on the CDN; the console polls it (owner or manager). */
  @Get(':id')
  @RequirePermission('assets.manage')
  @ApiOkResponse({ type: AssetDto })
  read(@CurrentActor() actor: MemberActor, @Param() params: AssetParamsDto): Promise<AssetView> {
    return this.service.read(actor, params.id);
  }
}
