import { toRentalResponse, toRentalSummary } from '../rental.response';
import { PERMISSIONS } from '@common/constants/permissions';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { Permissions } from '@common/decorators/permissions.decorator';
import type { CurrentUser as CurrentUserType } from '@common/types/current-user';
import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  HttpCode,
  Header,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { ConfirmationUploadInterceptor } from '../confirmation-upload.interceptor';
import { SettlementUploadInterceptor } from '../settlement-upload.interceptor';
import {
  RentalConfirmationService,
  type ConfirmationImage,
} from '../../application/rental-confirmation.service';
import {
  RentalSettlementService,
  type SettlementImage,
} from '../../application/rental-settlement.service';
import { ConfirmRentalReqDto, ConfirmationOptionsResDto } from '../rental-confirmation.dto';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiConsumes,
  ApiQuery,
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiUnauthorizedResponse,
  ApiPayloadTooLargeResponse,
} from '@nestjs/swagger';
import { RentalCreationService } from '../../application/rental-creation.service';
import { RentalLifecycleService } from '../../application/rental-lifecycle.service';
import { RentalReadService } from '../../application/rental-read.service';
import { RentalReturnService } from '../../application/rental-return.service';
import { RentalReadPresenter } from '../../application/rental-read.presenter';
import {
  AddRentalChargeReqDto,
  RescheduleRentalReqDto,
  TransitionRentalReqDto,
} from './dto/rental-lifecycle.dto';
import { CreateRentalOrderReqDto } from './dto/rental-creation.dto';
import { RentalCalendarOrderResDto, RentalCalendarQueryDto } from './dto/rental-calendar.dto';
import {
  RentalListQueryDto,
  RentalOrderPageResDto,
  RentalOrderResDto,
} from './dto/rental-order.dto';
import {
  ReturnPreviewResDto,
  ReturnRentalOrderReqDto,
  ReturnPreviewQueryDto,
} from './dto/rental-return.dto';
import {
  SettleRentalOrderReqDto,
  SettlementPreviewReqDto,
  SettlementPreviewResDto,
} from './dto/rental-settlement.dto';
import {
  toAddRentalChargeInput,
  toCreateRentalOrderInput,
  toRentalListQuery,
  toRescheduleRentalInput,
  toReturnRentalOrderInput,
  toTransitionRentalInput,
  toSettleRentalOrderInput,
} from '../rental.mapper';

import { ApiSurface } from '@common/decorators/api-surface.decorator';

@ApiTags('Admin - Rental Orders')
@ApiSurface('admin')
@ApiBearerAuth('access-token')
@Controller('admin/rental-orders')
export class AdminRentalController {
  constructor(
    private readonly reads: RentalReadService,
    private readonly creation: RentalCreationService,
    private readonly lifecycle: RentalLifecycleService,
    private readonly returns: RentalReturnService,
    private readonly confirmations: RentalConfirmationService,
    private readonly settlements: RentalSettlementService,
    private readonly responses: RentalReadPresenter,
  ) {}

  @Get()
  @Permissions(PERMISSIONS.RENTALS_VIEW)
  @ApiOperation({ summary: 'List/search orders; use from/until for calendar overlap queries' })
  @ApiOkResponse({ type: RentalOrderPageResDto })
  async list(@CurrentUser() user: CurrentUserType, @Query() query: RentalListQueryDto) {
    const page = await this.reads.list(user, toRentalListQuery(query));
    return {
      items: page.items.map((item) => toRentalSummary(this.responses.summary(item))),
      meta: page.meta,
    };
  }

  @Get('calendar')
  @Permissions(PERMISSIONS.RENTALS_VIEW)
  @ApiOperation({ summary: 'List orders overlapping a calendar range of up to 42 days' })
  @ApiOkResponse({ type: [RentalCalendarOrderResDto] })
  async calendar(@CurrentUser() user: CurrentUserType, @Query() query: RentalCalendarQueryDto) {
    const orders = await this.reads.listCalendar(user, query.from, query.until);
    return orders.map((order) => ({
      ...order,
      rentalStartAt: order.rentalStartAt.toISOString(),
      rentalEndAt: order.rentalEndAt.toISOString(),
    }));
  }

  @Get(':id')
  @Permissions(PERMISSIONS.RENTALS_VIEW)
  @ApiOkResponse({ type: RentalOrderResDto })
  get(@CurrentUser() user: CurrentUserType, @Param('id') id: string) {
    return this.reads
      .get(user, id)
      .then((order) => toRentalResponse(this.responses.details(order)));
  }

  @Post()
  @Permissions(PERMISSIONS.RENTALS_CREATE)
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Recommended for retries from admin/FE.',
  })
  @ApiOperation({ summary: 'Create order + price snapshots + physical allocations atomically' })
  @ApiCreatedResponse({ type: RentalOrderResDto })
  create(
    @CurrentUser() user: CurrentUserType,
    @Body() body: CreateRentalOrderReqDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.creation
      .create(user, toCreateRentalOrderInput(body), idempotencyKey)
      .then((order) => toRentalResponse(this.responses.details(order)));
  }

  @Patch(':id/schedule')
  @Permissions(PERMISSIONS.RENTALS_UPDATE)
  @ApiOperation({
    summary:
      'Reschedule within the policy window from original booking; preserve duration and recheck overlap',
  })
  @ApiOkResponse({ type: RentalOrderResDto })
  reschedule(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Body() body: RescheduleRentalReqDto,
  ) {
    return this.lifecycle
      .reschedule(user, id, toRescheduleRentalInput(body))
      .then((order) => toRentalResponse(this.responses.details(order)));
  }

  @Post(':id/confirm')
  @Permissions(PERMISSIONS.RENTALS_CONFIRM)
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Manually record rental and deposit receipts; atomically confirm without Payment API. Requires rentals.confirm.',
  })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(ConfirmationUploadInterceptor)
  @ApiBadRequestResponse({
    description:
      'Thông tin tài sản bảo đảm, ảnh chứng từ hoặc trạng thái đơn không hợp lệ (bao gồm trường hợp xác nhận lặp).',
  })
  @ApiForbiddenResponse({ description: 'Cần có quyền rentals.confirm.' })
  @ApiUnauthorizedResponse({ description: 'Yêu cầu xác thực.' })
  @ApiPayloadTooLargeResponse({ description: 'Ảnh chứng từ vượt quá 15 MiB.' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy đơn trong cửa hàng đã xác thực.' })
  @ApiOkResponse({ type: RentalOrderResDto })
  confirm(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Body() body: ConfirmRentalReqDto,
    @UploadedFile() file?: ConfirmationImage,
  ) {
    return this.confirmations
      .confirm(
        user,
        id,
        {
          paymentMethod: body.paymentMethod,
          collateralAmount: body.collateralAmount,
          note: body.note?.trim(),
        },
        file,
      )
      .then((order) => toRentalResponse(this.responses.details(order)));
  }

  @Get(':id/confirmation-options')
  @Permissions(PERMISSIONS.RENTALS_CONFIRM)
  @ApiForbiddenResponse({ description: 'Cần có quyền rentals.confirm.' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy đơn trong cửa hàng đã xác thực.' })
  @ApiUnauthorizedResponse({ description: 'Yêu cầu xác thực.' })
  @ApiOkResponse({ type: ConfirmationOptionsResDto })
  confirmationOptions(@CurrentUser() user: CurrentUserType, @Param('id') id: string) {
    return this.confirmations.options(user, id);
  }

  @Get(':id/confirmation/evidence')
  @ApiForbiddenResponse({ description: 'Cần có quyền rentals.confirm.' })
  @ApiNotFoundResponse({
    description: 'Không tìm thấy đơn hoặc ảnh chứng từ trong cửa hàng đã xác thực.',
  })
  @ApiUnauthorizedResponse({ description: 'Yêu cầu xác thực.' })
  @Header('Cache-Control', 'private, no-store')
  @Permissions(PERMISSIONS.RENTALS_CONFIRM)
  @ApiOkResponse({
    schema: { type: 'string', format: 'binary' },
    description: 'Evidence image; requires rentals.confirm. Private, no-store.',
  })
  async evidence(@CurrentUser() user: CurrentUserType, @Param('id') id: string) {
    const image = await this.confirmations.evidence(user, id);
    return new StreamableFile(image.body, {
      type: image.mimeType,
      disposition: 'attachment; filename="evidence"',
    });
  }

  @Post(':id/start')
  @Permissions(PERMISSIONS.RENTALS_UPDATE)
  @ApiOkResponse({ type: RentalOrderResDto })
  start(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Body() body: TransitionRentalReqDto,
  ) {
    return this.lifecycle
      .start(user, id, toTransitionRentalInput(body))
      .then((order) => toRentalResponse(this.responses.details(order)));
  }

  @Get(':id/return-preview')
  @Permissions(PERMISSIONS.RENTALS_RETURN)
  @ApiOperation({
    summary: 'Preview return details, calculate late fees and list items for inspection',
  })
  @ApiQuery({
    name: 'returnedAt',
    required: false,
    type: String,
    description: 'ISO-8601 string of actual return timestamp',
  })
  @ApiOkResponse({ type: ReturnPreviewResDto })
  returnPreview(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Query() query: ReturnPreviewQueryDto,
  ) {
    return this.returns.getReturnPreview(
      user,
      id,
      query.returnedAt ? new Date(query.returnedAt) : undefined,
    );
  }

  @Post(':id/return')
  @Permissions(PERMISSIONS.RENTALS_RETURN)
  @HttpCode(200)
  @ApiOperation({
    summary: 'Receive rental return with per-item inspection and optional manual charges',
  })
  @ApiOkResponse({ type: RentalOrderResDto })
  receiveReturn(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Body() body: ReturnRentalOrderReqDto,
  ) {
    return this.returns
      .receiveReturn(user, id, toReturnRentalOrderInput(body))
      .then((order) => toRentalResponse(this.responses.details(order)));
  }

  @Post(':id/settlement-preview')
  @Permissions(PERMISSIONS.RENTALS_SETTLE)
  @HttpCode(200)
  @ApiOperation({
    summary: 'Xem trước phí từng món và số tiền thu/hoàn theo ledger, chưa ghi thay đổi.',
  })
  @ApiOkResponse({ type: SettlementPreviewResDto })
  settlementPreview(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Body() body: SettlementPreviewReqDto,
  ) {
    return this.settlements.previewSettlement(
      user,
      id,
      body.feeOverrides?.map((item) => ({
        inventoryItemId: item.inventoryItemId,
        amount: item.amount,
        reason: item.reason,
      })),
    );
  }

  @Post(':id/settle')
  @Permissions(PERMISSIONS.RENTALS_SETTLE)
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Settle returned rental order; offsets charges against cash deposit, and completes order',
  })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(SettlementUploadInterceptor)
  @ApiOkResponse({ type: RentalOrderResDto })
  settle(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Body() body: SettleRentalOrderReqDto,
    @UploadedFile() file?: SettlementImage,
  ) {
    return this.settlements
      .settle(user, id, toSettleRentalOrderInput(body), file)
      .then((order) => toRentalResponse(this.responses.details(order)));
  }

  @Get(':id/settlement/evidence')
  @Permissions(PERMISSIONS.RENTALS_SETTLE)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({
    schema: { type: 'string', format: 'binary' },
    description: 'Settlement evidence image; requires rentals.settle. Private, no-store.',
  })
  async settlementEvidence(@CurrentUser() user: CurrentUserType, @Param('id') id: string) {
    const image = await this.settlements.evidence(user, id);
    return new StreamableFile(image.body, {
      type: image.mimeType,
      disposition: 'attachment; filename="settlement-evidence"',
    });
  }

  @Post(':id/cancel')
  @Permissions(PERMISSIONS.RENTALS_CANCEL)
  @ApiOperation({
    summary: 'Cancel a RESERVED order; confirmed and active orders cannot be cancelled',
  })
  @ApiOkResponse({ type: RentalOrderResDto })
  cancel(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Body() body: TransitionRentalReqDto,
  ) {
    return this.lifecycle
      .cancel(user, id, toTransitionRentalInput(body))
      .then((order) => toRentalResponse(this.responses.details(order)));
  }

  @Post(':id/charges')
  @Permissions(PERMISSIONS.RENTALS_UPDATE)
  @ApiOkResponse({ type: RentalOrderResDto })
  addCharge(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Body() body: AddRentalChargeReqDto,
  ) {
    return this.settlements
      .addCharge(user, id, toAddRentalChargeInput(body))
      .then((order) => toRentalResponse(this.responses.details(order)));
  }
}
