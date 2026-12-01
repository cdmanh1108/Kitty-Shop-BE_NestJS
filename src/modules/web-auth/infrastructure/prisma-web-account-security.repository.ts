import { Injectable } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import type {
  PasswordResetChallenge,
  WebAccountSecurityRepository,
} from '../domain/web-account-security.repository';
import { activeWebSession, lockWebAccount, revokeWebSessions } from './web-session-persistence';

@Injectable()
export class PrismaWebAccountSecurityRepository implements WebAccountSecurityRepository {
  constructor(private readonly prisma: PrismaService) {}

  async issuePasswordReset(email: string, challenge: PasswordResetChallenge, now: Date) {
    return this.prisma.$transaction(async (tx) => {
      const account = await tx.webAccount.findUnique({ where: { email }, select: { id: true } });
      if (!account) return false;
      await lockWebAccount(tx, account.id);
      const eligible = await tx.webAccount.findFirst({
        where: { id: account.id, disabledAt: null, emailVerifiedAt: { not: null } },
        select: { passwordReset: { select: { resendAvailableAt: true } } },
      });
      if (!eligible || (eligible.passwordReset && eligible.passwordReset.resendAvailableAt > now))
        return false;
      await tx.webPasswordReset.upsert({
        where: { accountId: account.id },
        create: { accountId: account.id, ...challenge },
        update: { ...challenge, sentAt: null, attemptCount: 0 },
      });
      return true;
    });
  }

  async markPasswordResetSent(id: string, now: Date) {
    await this.prisma.webPasswordReset.updateMany({
      where: { id, expiresAt: { gt: now } },
      data: { sentAt: now },
    });
  }

  findPasswordReset(email: string) {
    return this.prisma.webPasswordReset.findFirst({
      where: { account: { email, disabledAt: null, emailVerifiedAt: { not: null } } },
      select: { id: true, accountId: true },
    });
  }

  async completePasswordReset(
    input: Parameters<WebAccountSecurityRepository['completePasswordReset']>[0],
  ) {
    return this.prisma.$transaction(async (tx) => {
      await lockWebAccount(tx, input.accountId);
      const challenge = await tx.webPasswordReset.findFirst({
        where: {
          id: input.id,
          accountId: input.accountId,
          sentAt: { not: null },
          expiresAt: { gt: input.now },
          attemptCount: { lt: input.maxAttempts },
          account: { disabledAt: null, emailVerifiedAt: { not: null } },
        },
      });
      if (!challenge) return false;
      if (
        !timingSafeEqual(Buffer.from(challenge.otpHash, 'hex'), Buffer.from(input.otpHash, 'hex'))
      ) {
        await tx.webPasswordReset.update({
          where: { id: input.id },
          data: { attemptCount: { increment: 1 } },
        });
        return false;
      }
      await this.replacePassword(
        tx,
        input.accountId,
        input.passwordHash,
        input.now,
        'PASSWORD_RESET',
      );
      return true;
    });
  }

  async changePassword(input: Parameters<WebAccountSecurityRepository['changePassword']>[0]) {
    return this.prisma.$transaction(async (tx) => {
      await lockWebAccount(tx, input.accountId);
      const session = await tx.webRefreshTokenFamily.findFirst({
        where: {
          id: input.sessionId,
          accountId: input.accountId,
          ...activeWebSession(input.now),
          account: {
            passwordHash: input.previousHash,
            disabledAt: null,
            emailVerifiedAt: { not: null },
          },
        },
        select: { id: true },
      });
      if (!session) return false;
      await this.replacePassword(
        tx,
        input.accountId,
        input.passwordHash,
        input.now,
        'PASSWORD_CHANGED',
      );
      return true;
    });
  }

  async listSessions(accountId: string, now: Date) {
    const sessions = await this.prisma.webRefreshTokenFamily.findMany({
      where: { accountId, ...activeWebSession(now) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        createdAt: true,
        tokens: {
          where: { revokedAt: null, expiresAt: { gt: now } },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { userAgent: true, createdAt: true, expiresAt: true },
        },
      },
    });
    return sessions.flatMap(({ id, createdAt, tokens: [token] }) =>
      token
        ? [
            {
              id,
              createdAt,
              refreshedAt: token.createdAt,
              expiresAt: token.expiresAt,
              userAgent: token.userAgent,
            },
          ]
        : [],
    );
  }

  async revokeSessions(
    accountId: string,
    currentSessionId: string,
    now: Date,
    targetSessionId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await lockWebAccount(tx, accountId);
      const current = await tx.webRefreshTokenFamily.findFirst({
        where: { id: currentSessionId, accountId, ...activeWebSession(now) },
        select: { id: true },
      });
      if (!current) return false;
      await revokeWebSessions(
        tx,
        accountId,
        now,
        'SESSION_REVOKED',
        targetSessionId
          ? { equals: targetSessionId, not: currentSessionId }
          : { not: currentSessionId },
      );
      return true;
    });
  }

  private async replacePassword(
    tx: Prisma.TransactionClient,
    accountId: string,
    passwordHash: string,
    now: Date,
    reason: string,
  ) {
    await tx.webAccount.update({ where: { id: accountId }, data: { passwordHash } });
    await tx.webPasswordReset.deleteMany({ where: { accountId } });
    await revokeWebSessions(tx, accountId, now, reason);
  }
}
