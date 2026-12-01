import type { Prisma } from '@prisma/client';

export function lockWebAccount(tx: Prisma.TransactionClient, accountId: string) {
  return tx.$queryRaw`SELECT id FROM web_accounts WHERE id = ${accountId}::uuid FOR UPDATE`;
}

export function activeWebSession(now: Date) {
  return {
    revokedAt: null,
    account: { disabledAt: null, emailVerifiedAt: { not: null } },
    tokens: { some: { revokedAt: null, expiresAt: { gt: now } } },
  } satisfies Prisma.WebRefreshTokenFamilyWhereInput;
}

/** Call with the account locked so rotation and credential changes share a write order. */
export async function revokeWebSessions(
  tx: Prisma.TransactionClient,
  accountId: string,
  now: Date,
  revocationReason: string,
  familyId?: string | { equals?: string; not: string },
) {
  await tx.webRefreshTokenFamily.updateMany({
    where: { accountId, id: familyId, revokedAt: null },
    data: { revokedAt: now, revocationReason },
  });
  await tx.webRefreshToken.updateMany({
    where: { accountId, familyId, revokedAt: null },
    data: { revokedAt: now, revocationReason },
  });
}
