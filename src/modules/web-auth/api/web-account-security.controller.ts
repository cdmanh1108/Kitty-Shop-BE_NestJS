import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Req,
  Res,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { ApiSurface } from '@common/decorators/api-surface.decorator';
import { Public } from '@common/decorators/public.decorator';
import { ErrorResDto } from '@common/dto/response.dto';
import {
  WEB_CLIENT_CONTEXT_HEADER,
  WEB_CLIENT_CONTEXT_REQUIRED,
} from '@common/web-client-context/verified-web-client';
import { WebAccountSecurityService } from '../application/web-account-security.service';
import { WebAuthOriginGuard, WebJwtAuthGuard, type WebAuthRequest } from '../public';
import { WebAuthCookies } from './web-auth-cookies';
import { WebEmailDto } from './web-auth.dto';
import {
  WebAccountActionDto,
  WebPasswordChangeDto,
  WebPasswordResetDto,
  WebResetRequestedDto,
  WebRevokeSessionDto,
  WebSessionsDto,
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
  constructor(
    private readonly security: WebAccountSecurityService,
    private readonly cookies: WebAuthCookies,
  ) {}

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

  @Post('change-password')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(WebJwtAuthGuard)
  @ApiCookieAuth('web-access')
  @ApiUnauthorizedResponse({ type: ErrorResDto })
  @ApiOperation({ operationId: 'changeWebPassword' })
  @ApiOkResponse({ type: WebAccountActionDto })
  async change(
    @Req() request: WebAuthRequest,
    @Body() input: WebPasswordChangeDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<WebAccountActionDto> {
    const user = request.webUser!;
    await this.security.changePassword(
      user.id,
      user.sessionId,
      input.currentPassword,
      input.newPassword,
    );
    response.clearCookie(this.cookies.accessName, this.cookies.accessOptions);
    response.clearCookie(this.cookies.refreshName, this.cookies.refreshOptions);
    return { success: true };
  }

  @Get('sessions')
  @Header('Cache-Control', 'no-store')
  @UseGuards(WebJwtAuthGuard)
  @ApiCookieAuth('web-access')
  @ApiUnauthorizedResponse({ type: ErrorResDto })
  @ApiOperation({ operationId: 'getWebSessions' })
  @ApiOkResponse({ type: WebSessionsDto })
  async sessions(@Req() request: WebAuthRequest): Promise<WebSessionsDto> {
    const user = request.webUser!;
    return { sessions: await this.security.listSessions(user.id, user.sessionId) };
  }

  @Post('revoke-session')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @UseGuards(WebJwtAuthGuard)
  @ApiCookieAuth('web-access')
  @ApiUnauthorizedResponse({ type: ErrorResDto })
  @ApiOperation({ operationId: 'revokeWebSession' })
  @ApiOkResponse({ type: WebAccountActionDto })
  async revoke(
    @Req() request: WebAuthRequest,
    @Body() input: WebRevokeSessionDto,
  ): Promise<WebAccountActionDto> {
    const user = request.webUser!;
    await this.security.revokeSessions(user.id, user.sessionId, input.sessionId);
    return { success: true };
  }

  @Post('revoke-other-sessions')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @UseGuards(WebJwtAuthGuard)
  @ApiCookieAuth('web-access')
  @ApiUnauthorizedResponse({ type: ErrorResDto })
  @ApiOperation({ operationId: 'revokeOtherWebSessions' })
  @ApiOkResponse({ type: WebAccountActionDto })
  async revokeOthers(@Req() request: WebAuthRequest): Promise<WebAccountActionDto> {
    const user = request.webUser!;
    await this.security.revokeSessions(user.id, user.sessionId);
    return { success: true };
  }
}
