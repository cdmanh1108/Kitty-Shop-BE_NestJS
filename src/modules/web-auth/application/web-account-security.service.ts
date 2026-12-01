import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { compare, hash } from 'bcryptjs';
import { createHmac, randomUUID } from 'node:crypto';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { CLOCK, type Clock } from '@common/clock/clock';
import {
  APPLICATION_LOGGER,
  silentApplicationLog,
  type ApplicationLog,
  type ApplicationLoggerFactory,
} from '@common/logging/application-logger.port';
import type { AppConfiguration } from '@config/configuration';
import {
  WEB_ACCOUNT_SECURITY_REPOSITORY,
  type WebAccountSecurityRepository,
} from '../domain/web-account-security.repository';
import { WEB_AUTH_REPOSITORY, type WebAuthRepository } from '../domain/web-auth.repository';
import { webAuthError } from '../domain/web-auth.errors';
import {
  VERIFICATION_CODE_GENERATOR,
  VERIFICATION_CODE_SENDER,
  type VerificationCodeGenerator,
  type VerificationCodeSender,
} from '../domain/verification-code';
import { normalizeWebAuthEmail, validateWebAuthPassword } from './web-auth.credentials';

@Injectable()
export class WebAccountSecurityService {
  private readonly logger: ApplicationLog;

  constructor(
    @Inject(WEB_ACCOUNT_SECURITY_REPOSITORY)
    private readonly security: WebAccountSecurityRepository,
    @Inject(WEB_AUTH_REPOSITORY) private readonly accounts: WebAuthRepository,
    @Inject(VERIFICATION_CODE_GENERATOR) private readonly codes: VerificationCodeGenerator,
    @Inject(VERIFICATION_CODE_SENDER) private readonly sender: VerificationCodeSender,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly config: ConfigService<AppConfiguration, true>,
    @Optional() @Inject(APPLICATION_LOGGER) loggerFactory?: ApplicationLoggerFactory,
  ) {
    this.logger = loggerFactory?.create(WebAccountSecurityService.name) ?? silentApplicationLog;
  }

  async requestPasswordReset(rawEmail: string) {
    const email = normalizeWebAuthEmail(rawEmail);
    const now = this.clock.now();
    const { otpTtlSeconds, resendCooldownSeconds } = this.config.get('webAuth', { infer: true });
    const id = randomUUID();
    const code = this.codes.generate();
    // Reserve the per-account cooldown before scheduling delivery. All addresses receive the same reply.
    const [issued] = await Promise.all([
      this.security.issuePasswordReset(
        email,
        {
          id,
          otpHash: this.otpHash(id, code),
          expiresAt: new Date(now.getTime() + otpTtlSeconds * 1000),
          resendAvailableAt: new Date(now.getTime() + resendCooldownSeconds * 1000),
        },
        now,
      ),
      delay(150),
    ]);
    if (issued) void this.deliverPasswordReset(email, code, id);
    return { retryAfterSeconds: resendCooldownSeconds };
  }

  async resetPassword(input: { email: string; otp: string; newPassword: string }) {
    const email = normalizeWebAuthEmail(input.email);
    validateWebAuthPassword(input.newPassword);
    const challenge = await this.security.findPasswordReset(email);
    const passwordHash = await hash(input.newPassword, 12);
    if (
      !challenge ||
      !(await this.security.completePasswordReset({
        ...challenge,
        otpHash: this.otpHash(challenge.id, input.otp),
        passwordHash,
        now: this.clock.now(),
        maxAttempts: this.config.get('webAuth', { infer: true }).otpMaxAttempts,
      }))
    )
      webAuthError('PASSWORD_RESET_INVALID');
  }

  async changePassword(
    accountId: string,
    sessionId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    validateWebAuthPassword(currentPassword);
    validateWebAuthPassword(newPassword);
    const account = await this.accounts.findAccountById(accountId);
    if (!account || account.disabledAt || !account.emailVerifiedAt) webAuthError('AUTH_REQUIRED');
    if (!(await compare(currentPassword, account.passwordHash)))
      webAuthError('CURRENT_PASSWORD_INVALID');
    if (currentPassword === newPassword) webAuthError('PASSWORD_UNCHANGED');
    const passwordHash = await hash(newPassword, 12);
    if (
      !(await this.security.changePassword({
        accountId,
        sessionId,
        previousHash: account.passwordHash,
        passwordHash,
        now: this.clock.now(),
      }))
    )
      webAuthError('AUTH_REQUIRED');
  }

  async listSessions(accountId: string, sessionId: string) {
    const sessions = await this.security.listSessions(accountId, this.clock.now());
    return sessions.map(({ id, userAgent, createdAt, refreshedAt, expiresAt }) => ({
      id,
      device: describeDevice(userAgent),
      current: id === sessionId,
      createdAt: createdAt.toISOString(),
      refreshedAt: refreshedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    }));
  }

  async revokeSessions(accountId: string, sessionId: string, targetSessionId?: string) {
    if (targetSessionId === sessionId) webAuthError('USE_CURRENT_SESSION_LOGOUT');
    if (
      !(await this.security.revokeSessions(accountId, sessionId, this.clock.now(), targetSessionId))
    )
      webAuthError('AUTH_REQUIRED');
  }

  private async deliverPasswordReset(email: string, code: string, id: string) {
    try {
      // Provider latency and rejection must not reveal whether the email belongs to an account.
      await setImmediate();
      await this.sender.send(email, code, id, 'password-reset');
      await this.security.markPasswordResetSent(id, this.clock.now());
    } catch {
      this.logger.error({ event: 'web_auth.password_reset_delivery_failed' });
    }
  }

  private otpHash(id: string, code: string) {
    return createHmac('sha256', this.config.get('webAuth', { infer: true }).otpHashSecret)
      .update(`web-password-reset:${id}:${code}`)
      .digest('hex');
  }
}

function describeDevice(userAgent: string | null) {
  const agent = userAgent ?? '';
  const browser = [
    [/Edg(?:e|A|iOS)?\//, 'Edge'],
    [/Firefox\/|FxiOS\//, 'Firefox'],
    [/SamsungBrowser\//, 'Samsung Internet'],
    [/Chrome\/|CriOS\//, 'Chrome'],
    [/Safari\//, 'Safari'],
  ] as const;
  const platforms = [
    [/iPad|iPhone|iPod/, 'iOS'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Macintosh|Mac OS/, 'macOS'],
    [/Linux/, 'Linux'],
  ] as const;
  const labels = [
    browser.find(([pattern]) => pattern.test(agent))?.[1],
    platforms.find(([pattern]) => pattern.test(agent))?.[1],
  ];
  return labels.filter(Boolean).join(' · ') || 'Thiết bị chưa xác định';
}
