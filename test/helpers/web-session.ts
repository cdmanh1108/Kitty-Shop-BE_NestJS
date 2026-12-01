import { JwtService } from '@nestjs/jwt';
import { randomBytes, randomUUID } from 'node:crypto';
import type { PrismaService } from '../../src/database/prisma/prisma.service';

export async function createVerifiedWebAccount(
  prisma: PrismaService,
  email = `web-${randomUUID()}@example.test`,
) {
  return prisma.webAccount.create({
    data: { email, passwordHash: 'test-only-unused', emailVerifiedAt: new Date() },
  });
}

export async function webAccessCookie(
  prisma: PrismaService,
  accountId: string,
  expiresIn = 900,
  tokenMarker?: string,
): Promise<string> {
  const sid = randomUUID();
  await prisma.$transaction([
    prisma.webRefreshTokenFamily.create({ data: { id: sid, accountId } }),
    prisma.webRefreshToken.create({
      data: {
        accountId,
        familyId: sid,
        tokenHash: randomBytes(32).toString('hex'),
        expiresAt: new Date('2099-01-01T00:00:00Z'),
      },
    }),
  ]);
  const token = new JwtService({ secret: process.env.WEB_JWT_ACCESS_SECRET }).sign(
    { sub: accountId, sid, surface: 'web', tokenMarker },
    { algorithm: 'HS256', issuer: 'kitty-api', audience: 'kitty-web', expiresIn },
  );
  return `kitty_web_access=${token}`;
}
