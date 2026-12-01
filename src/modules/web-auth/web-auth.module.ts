import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import type { AppConfiguration } from '@config/configuration';
import { ClockModule } from '@common/clock/clock.module';
import { WebAuthController } from './api/web-auth.controller';
import { WebAccountSecurityController } from './api/web-account-security.controller';
import { WebAccountSecurityService } from './application/web-account-security.service';
import { WEB_ACCOUNT_SECURITY_REPOSITORY } from './domain/web-account-security.repository';
import { PrismaWebAccountSecurityRepository } from './infrastructure/prisma-web-account-security.repository';
import { AdminWebAccountController } from './api/admin-web-account.controller';
import { AdminWebAccountService } from './application/admin-web-account.service';
import { ADMIN_WEB_ACCOUNT_READER } from './domain/admin-web-account-reader';
import { PrismaAdminWebAccountReader } from './infrastructure/prisma-admin-web-account.reader';
import { WebRegistrationService } from './application/web-registration.service';
import { WebSessionService } from './application/web-session.service';
import { WebProfileService } from './application/web-profile.service';
import { OptionalWebJwtAuthGuard, WebJwtAuthGuard, WebAuthOriginGuard } from './public';
import { WebAuthCookies } from './api/web-auth-cookies';
import { WEB_AUTH_REPOSITORY } from './domain/web-auth.repository';
import { VERIFICATION_CODE_GENERATOR, VERIFICATION_CODE_SENDER } from './domain/verification-code';
import { PrismaWebAuthRepository } from './infrastructure/prisma-web-auth.repository';
import { ConfiguredVerificationCodeGenerator } from './infrastructure/configured-verification-code.adapter';
import {
  createResendEmailClient,
  RESEND_EMAIL_CLIENT,
  ResendVerificationCodeSender,
  type ResendEmailClient,
} from './infrastructure/resend-verification-code.sender';

@Module({
  imports: [
    ClockModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfiguration, true>) => ({
        secret: config.get('webAuth', { infer: true }).accessSecret,
      }),
    }),
  ],
  controllers: [WebAuthController, WebAccountSecurityController, AdminWebAccountController],
  providers: [
    WebRegistrationService,
    WebSessionService,
    WebProfileService,
    WebAccountSecurityService,
    { provide: WEB_ACCOUNT_SECURITY_REPOSITORY, useClass: PrismaWebAccountSecurityRepository },
    AdminWebAccountService,
    { provide: ADMIN_WEB_ACCOUNT_READER, useClass: PrismaAdminWebAccountReader },
    WebAuthCookies,
    WebJwtAuthGuard,
    OptionalWebJwtAuthGuard,
    WebAuthOriginGuard,
    { provide: WEB_AUTH_REPOSITORY, useClass: PrismaWebAuthRepository },
    { provide: VERIFICATION_CODE_GENERATOR, useClass: ConfiguredVerificationCodeGenerator },
    {
      provide: RESEND_EMAIL_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfiguration, true>): ResendEmailClient =>
        createResendEmailClient(config.get('email', { infer: true }).resendApiKey),
    },
    {
      provide: VERIFICATION_CODE_SENDER,
      inject: [RESEND_EMAIL_CLIENT, ConfigService],
      useFactory: (
        client: ResendEmailClient,
        config: ConfigService<AppConfiguration, true>,
      ): ResendVerificationCodeSender => new ResendVerificationCodeSender(client, config),
    },
  ],
  exports: [
    WebAuthCookies,
    WebSessionService,
    WebJwtAuthGuard,
    OptionalWebJwtAuthGuard,
    WebAuthOriginGuard,
    JwtModule,
  ],
})
export class WebAuthModule {}
