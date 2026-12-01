import { setTimeout as delay } from 'node:timers/promises';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash } from 'bcryptjs';
import type { Server } from 'node:http';
import * as request from 'supertest';
import { CLOCK } from '../../src/common/clock/clock';
import type { PrismaService } from '../../src/database/prisma/prisma.service';
import {
  VERIFICATION_CODE_GENERATOR,
  VERIFICATION_CODE_SENDER,
} from '../../src/modules/web-auth/domain/verification-code';
import { createTestApp } from '../helpers/test-app';
import {
  connectTestDatabase,
  disconnectTestDatabase,
  resetTestDatabase,
} from '../helpers/test-database';

const base = '/api/v1/web/auth';
const email = 'account-security@example.test';
const oldPassword = 'test-original-password';
const newPassword = 'test-replacement-password';
let now = new Date('2031-01-01T08:00:00Z');
let code = '001439';
let ipSequence = 0;
const clientIp = () => `198.51.100.${++ipSequence}`;

function authCookies(headers: { 'set-cookie'?: string | string[] }) {
  const value = headers['set-cookie'];
  const cookies = Array.isArray(value) ? value : value ? [value] : [];
  if (cookies.length !== 2) throw new Error('Expected two authentication cookies');
  return cookies.map((cookie) => cookie.split(';')[0]!).join('; ');
}

function sessionId(cookie: string): string {
  const token = cookie.split('; ').find((part) => part.startsWith('kitty_web_access='));
  if (!token) throw new Error('Expected the access cookie');
  const decoded: unknown = new JwtService().decode(token.slice('kitty_web_access='.length));
  if (
    !decoded ||
    typeof decoded !== 'object' ||
    !('sid' in decoded) ||
    typeof decoded.sid !== 'string'
  )
    throw new Error('Expected a session-bound access JWT');
  return decoded.sid;
}

describe('Web account security end-to-end', () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  const sender = jest.fn().mockResolvedValue(undefined);

  beforeAll(async () => {
    prisma = await connectTestDatabase();
    app = await createTestApp((builder) =>
      builder
        .overrideProvider(CLOCK)
        .useValue({ now: () => now })
        .overrideProvider(VERIFICATION_CODE_GENERATOR)
        .useValue({ generate: () => code })
        .overrideProvider(VERIFICATION_CODE_SENDER)
        .useValue({ send: sender }),
    );
    server = app.getHttpServer() as Server;
  });

  beforeEach(async () => {
    now = new Date('2031-01-01T08:00:00Z');
    code = '001439';
    sender.mockClear();
    await resetTestDatabase(prisma);
    await createAccount(email);
  });

  afterAll(async () => {
    await app?.close();
    await disconnectTestDatabase();
  });

  async function createAccount(address: string) {
    return prisma.webAccount.create({
      data: { email: address, passwordHash: await hash(oldPassword, 4), emailVerifiedAt: now },
    });
  }

  function post(path: string) {
    return request(server).post(`${base}/${path}`).set('X-Forwarded-For', clientIp());
  }

  async function login(
    address = email,
    password = oldPassword,
    agent = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0',
  ) {
    const response = await post('login')
      .set('User-Agent', agent)
      .send({ email: address, password })
      .expect(200);
    return authCookies(response.headers);
  }

  async function waitForDelivery() {
    for (let i = 0; i < 50; i++) {
      const challenge = await prisma.webPasswordReset.findFirst({
        where: { account: { email }, sentAt: { not: null } },
      });
      if (challenge) return challenge;
      await delay(20);
    }
    throw new Error('The synthetic reset email was not marked as delivered');
  }

  it('returns a generic request response and admits only one reset while revoking existing access and refresh credentials', async () => {
    const previous = await login();
    const unknown = await post('forgot-password')
      .send({ email: 'missing@example.test' })
      .expect(200);
    const known = await post('forgot-password')
      .send({ email: ` ${email.toUpperCase()} ` })
      .expect(200);
    expect(known.body).toEqual(unknown.body);
    expect(known.body).toEqual({ retryAfterSeconds: 60 });
    const reset = await waitForDelivery();
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sender).toHaveBeenCalledWith(email, code, reset.id, 'password-reset');
    expect(reset.otpHash).toMatch(/^[a-f0-9]{64}$/);
    await post('forgot-password').send({ email }).expect(200);
    expect(sender).toHaveBeenCalledTimes(1);

    const payload = { email, otp: code, newPassword };
    await post('reset-password')
      .send({ ...payload, otp: '100005' })
      .expect(400);
    const attempts = await Promise.all([
      post('reset-password').send(payload),
      post('reset-password').send(payload),
    ]);
    expect(attempts.map((response) => response.status).sort()).toEqual([200, 400]);
    expect(await prisma.webPasswordReset.count()).toBe(0);
    await request(server).get(`${base}/me`).set('Cookie', previous).expect(401);
    await post('refresh').set('Cookie', previous).send({}).expect(401);
    await post('login').send({ email, password: oldPassword }).expect(401);
    await login(email, newPassword);
  });

  it('limits wrong codes, invalidates replaced codes and rejects expired codes', async () => {
    await post('forgot-password').send({ email }).expect(200);
    const older = await waitForDelivery();
    const initialCode = code;
    for (let attempt = 0; attempt < 5; attempt++) {
      await post('reset-password').send({ email, otp: '100005', newPassword }).expect(400);
    }
    await post('reset-password').send({ email, otp: initialCode, newPassword }).expect(400);
    const blocked = await prisma.webPasswordReset.findUniqueOrThrow({ where: { id: older.id } });
    expect(blocked.attemptCount).toBe(5);

    now = new Date(now.getTime() + 61_000);
    code = '004718';
    await post('forgot-password').send({ email }).expect(200);
    const replacement = await waitForDelivery();
    expect(replacement.id).not.toBe(older.id);
    await post('reset-password').send({ email, otp: initialCode, newPassword }).expect(400);
    now = new Date(replacement.expiresAt.getTime());
    await post('reset-password').send({ email, otp: code, newPassword }).expect(400);
    await login();
  });

  it('requires the current password and clears all sessions and pending reset codes after a change', async () => {
    const first = await login();
    const second = await login();
    await post('forgot-password').send({ email }).expect(200);
    await waitForDelivery();
    const payload = { currentPassword: oldPassword, newPassword };
    await post('change-password').send(payload).expect(401);
    await post('change-password')
      .set('Cookie', first)
      .send({ ...payload, currentPassword: 'test-wrong-password' })
      .expect(400)
      .expect((response) =>
        expect(response.body).toMatchObject({ code: 'CURRENT_PASSWORD_INVALID' }),
      );
    const result = await post('change-password').set('Cookie', first).send(payload).expect(200);
    expect(authCookies(result.headers)).toBe('kitty_web_access=; kitty_web_refresh=');
    for (const cookie of [first, second]) {
      await request(server).get(`${base}/me`).set('Cookie', cookie).expect(401);
      await post('refresh').set('Cookie', cookie).send({}).expect(401);
    }
    expect(await prisma.webPasswordReset.count()).toBe(0);
    await login(email, newPassword);
  });

  it('keeps the same session after rotation and revokes only the account-owned sessions selected', async () => {
    const otherAddress = 'another-account@example.test';
    await createAccount(otherAddress);
    const current = await login();
    const secondary = await login(
      email,
      oldPassword,
      'Mozilla/5.0 (iPhone) Version/17.0 Safari/604.1',
    );
    const third = await login();
    const other = await login(otherAddress);
    const list = await request(server).get(`${base}/sessions`).set('Cookie', current).expect(200);
    const { sessions } = list.body as {
      sessions: { id: string; current: boolean; device: string }[];
    };
    expect(sessions).toHaveLength(3);
    expect(sessions.find((session) => session.id === sessionId(current))).toMatchObject({
      current: true,
      device: 'Chrome · Windows',
    });
    expect(sessions.find((session) => session.id === sessionId(secondary))).toMatchObject({
      current: false,
      device: 'Safari · iOS',
    });
    expect(JSON.stringify(list.body)).not.toContain(sessionId(other));
    expect(JSON.stringify(list.body)).not.toContain('Mozilla');

    await post('revoke-session')
      .set('Cookie', current)
      .send({ sessionId: sessionId(other) })
      .expect(200);
    await request(server).get(`${base}/me`).set('Cookie', other).expect(200);
    const [concurrentRefresh] = await Promise.all([
      post('refresh').set('Cookie', secondary).send({}),
      post('revoke-session')
        .set('Cookie', current)
        .send({ sessionId: sessionId(secondary) })
        .expect(200),
    ]);
    expect([200, 401]).toContain(concurrentRefresh.status);
    if (concurrentRefresh.status === 200) {
      const replacement = authCookies(concurrentRefresh.headers);
      await request(server).get(`${base}/me`).set('Cookie', replacement).expect(401);
      await post('refresh').set('Cookie', replacement).send({}).expect(401);
    }
    await request(server).get(`${base}/me`).set('Cookie', secondary).expect(401);
    await post('refresh').set('Cookie', secondary).send({}).expect(401);

    const refreshed = authCookies(
      (await post('refresh').set('Cookie', current).send({}).expect(200)).headers,
    );
    expect(sessionId(refreshed)).toBe(sessionId(current));
    await post('revoke-other-sessions').set('Cookie', refreshed).send({}).expect(200);
    await request(server).get(`${base}/me`).set('Cookie', third).expect(401);
    await request(server).get(`${base}/me`).set('Cookie', refreshed).expect(200);
    await request(server).get(`${base}/me`).set('Cookie', other).expect(200);
    await post('logout').set('Cookie', refreshed).send({}).expect(200);
    await request(server).get(`${base}/me`).set('Cookie', refreshed).expect(401);
  });

  it('renews pre-release Web cookies through their existing refresh session', async () => {
    const account = await prisma.webAccount.findUniqueOrThrow({
      where: { email },
      select: { id: true },
    });
    const current = await login();
    const legacy = new JwtService({ secret: process.env.WEB_JWT_ACCESS_SECRET }).sign(
      { sub: account.id, surface: 'web' },
      { algorithm: 'HS256', issuer: 'kitty-api', audience: 'kitty-web', expiresIn: 900 },
    );
    const refresh = current.split('; ').find((cookie) => cookie.startsWith('kitty_web_refresh='));
    const cookies = `kitty_web_access=${legacy}; ${refresh}`;
    await request(server).get(`${base}/me`).set('Cookie', cookies).expect(401);
    const renewed = authCookies(
      (await post('refresh').set('Cookie', cookies).send({}).expect(200)).headers,
    );
    expect(sessionId(renewed)).toBe(sessionId(current));
    await request(server).get(`${base}/me`).set('Cookie', renewed).expect(200);
  });
});
