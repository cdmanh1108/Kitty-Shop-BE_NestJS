import { Body, Controller, Header, HttpCode, Post, SetMetadata, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ApiSurface } from '@common/decorators/api-surface.decorator';
import { Public } from '@common/decorators/public.decorator';
import { ErrorResDto } from '@common/dto/response.dto';
import {
  WEB_CLIENT_CONTEXT_HEADER,
  WEB_CLIENT_CONTEXT_REQUIRED,
} from '@common/web-client-context/verified-web-client';
import { WebAccountSecurityService } from '../application/web-account-security.service';
import { WebAuthOriginGuard } from '../public';
import { WebEmailDto } from './web-auth.dto';
import {
  WebAccountActionDto,
  WebPasswordResetDto,
  WebResetRequestedDto,
} from './web-account-security.dto';

@ApiTags('Web - Auth')
@ApiSurface('web')
@Public()
@SetMetadata(WEB_CLIENT_CONTEXT_REQUIRED, true)
@ApiHeader({
  name: WEB_CLIENT_CONTEXT_HEADER,
  required: true,
  schema: { type: 'string', maxLength: 180 },
})
@Controller('web/auth')
@UseGuards(WebAuthOriginGuard)
@ApiBadRequestResponse({ type: ErrorResDto })
@ApiForbiddenResponse({ type: ErrorResDto })
@ApiTooManyRequestsResponse({ type: ErrorResDto })
export class WebAccountSecurityController {
  constructor(private readonly security: WebAccountSecurityService) {}

  @Post('forgot-password')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ operationId: 'requestWebPasswordReset' })
  @ApiOkResponse({ type: WebResetRequestedDto })
  requestReset(@Body() input: WebEmailDto): Promise<WebResetRequestedDto> {
    return this.security.requestPasswordReset(input.email);
  }

  @Post('reset-password')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @ApiOperation({ operationId: 'resetWebPassword' })
  @ApiOkResponse({ type: WebAccountActionDto })
  async reset(@Body() input: WebPasswordResetDto): Promise<WebAccountActionDto> {
    await this.security.resetPassword(input);
    return { success: true };
  }
}
