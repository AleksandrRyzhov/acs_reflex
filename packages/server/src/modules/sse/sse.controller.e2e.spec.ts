import 'reflect-metadata';

import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type ErrorResponse, setupZodLocale } from '@reflex/shared';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../app.module';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import { createE2eDatabase, type E2eDatabase } from '../../testing/e2e-database';
import { signLicense, type LicensePayload } from '../license/license.format';
import { PasswordService } from '../auth/password.service';
import { SSE_HEARTBEAT_INTERVAL_MS } from './sse.constants';
import { SseHub } from './sse.hub';

setupZodLocale();

const DEV_HWID = {
  cpuSerial: '10000000abcd1234',
  mac: 'dc:a6:32:11:22:33',
  sdCid: '035344534c33324780a1b2c3d400e1f2',
};

const vendor = generateKeyPairSync('ed25519');
const vendorPublicBase64 = (
  vendor.publicKey.export({ type: 'spki', format: 'der' }) as Buffer
).toString('base64');

function issueKey(overrides: Partial<LicensePayload> = {}): string {
  return signLicense(
    { v: 1, id: 'LIC-TEST-SSE-0001', hwid: DEV_HWID, issued: new Date().toISOString(), ...overrides },
    vendor.privateKey,
  );
}

/** Ускоренный heartbeat — тест не должен ждать 25 секунд, чтобы увидеть пинг. */
const TEST_HEARTBEAT_MS = 30;

describe('SseController (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let hub: SseHub;
  let baseUrl: string;
  let database: E2eDatabase;
  const passwordService = new PasswordService();
  const openReaders: ReadableStreamDefaultReader[] = [];

  beforeAll(async () => {
    database = await createE2eDatabase('sse');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppConfigService)
      .useValue(
        new (class {
          readonly licensePublicKey = vendorPublicBase64;
          readonly nodeEnv = 'test';
          readonly isProduction = false;
          readonly isTest = true;
          readonly databaseUrl = database.databaseUrl;
          readonly port = 0;
          readonly devHwidFile = process.env.DEV_HWID_FILE ?? '.hwid.dev.json';
          readonly allowedOrigins = ['http://localhost:5173'];
        })(),
      )
      .overrideProvider(SSE_HEARTBEAT_INTERVAL_MS)
      .useValue(TEST_HEARTBEAT_MS)
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    await app.init();
    await app.listen(0);

    baseUrl = `${await app.getUrl()}/api`;
    prisma = moduleRef.get(PrismaService);
    hub = moduleRef.get(SseHub);

    const activationResponse = await fetch(`${baseUrl}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        licenseKey: issueKey(),
        login: 'admin-sse',
        password: 'Passw0rd!',
        passwordConfirm: 'Passw0rd!',
      }),
    });

    if (!activationResponse.ok) {
      const body = (await activationResponse.json()) as ErrorResponse;
      throw new Error(`Активация не удалась: ${activationResponse.status} ${JSON.stringify(body)}`);
    }
  });

  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });

  afterEach(async () => {
    // Не закрытый reader держит соединение открытым, а его хендл —
    // процесс bun test от завершения.
    for (const reader of openReaders.splice(0)) {
      await reader.cancel().catch(() => undefined);
    }
    await prisma.session.deleteMany();
  });

  function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async function createSessionFor(userId: string): Promise<string> {
    const token = randomUUID();
    await prisma.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        csrfToken: randomUUID(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    return token;
  }

  async function createOperator(): Promise<{ id: string }> {
    return prisma.user.create({
      data: {
        login: `operator-sse-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: await passwordService.hash('Passw0rd!'),
        displayName: 'Тестовый оператор',
        isActive: true,
      },
    });
  }

  async function openStream(sessionCookie: string): Promise<{
    response: Response;
    reader: ReadableStreamDefaultReader;
  }> {
    const response = await fetch(`${baseUrl}/sse`, {
      headers: { cookie: `Authorization=${sessionCookie}` },
    });
    const reader = response.body!.getReader() as unknown as ReadableStreamDefaultReader;
    openReaders.push(reader);
    return { response, reader };
  }

  it('без сессии — 401', async () => {
    const response = await fetch(`${baseUrl}/sse`);

    expect(response.status).toBe(401);
    const body = (await response.json()) as ErrorResponse;
    expect(body.code).toBe('auth.sessionExpired');
  });

  it('с сессией — 200, text/event-stream, соединение попадает в реестр', async () => {
    const user = await createOperator();
    const sessionCookie = await createSessionFor(user.id);
    const before = hub.count();

    const { response } = await openStream(sessionCookie);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toStartWith('text/event-stream');
    expect(response.headers.get('x-accel-buffering')).toBe('no');
    expect(hub.count()).toBe(before + 1);
  });

  it('после закрытия клиентом соединение исчезает из реестра', async () => {
    const user = await createOperator();
    const sessionCookie = await createSessionFor(user.id);
    const before = hub.count();

    const { reader } = await openStream(sessionCookie);
    expect(hub.count()).toBe(before + 1);

    await reader.cancel();
    // unregister срабатывает на событие 'close' сокета — не синхронно с cancel().
    await waitUntil(() => hub.count() === before);
    expect(hub.count()).toBe(before);
  });

  it('heartbeat приходит с настроенным интервалом', async () => {
    const user = await createOperator();
    const sessionCookie = await createSessionFor(user.id);

    const { reader } = await openStream(sessionCookie);

    const { value, done } = await reader.read();
    expect(done).toBe(false);
    const chunk = new TextDecoder().decode(value);
    expect(chunk).toContain(':');
  });

  it('превышение лимита соединений на пользователя даёт sse.tooManyConnections', async () => {
    const user = await createOperator();
    const sessionCookie = await createSessionFor(user.id);

    // Лимит на пользователя — 10; открываем 10 успешных и проверяем 11-е.
    for (let i = 0; i < 10; i += 1) {
      const { response } = await openStream(sessionCookie);
      expect(response.status).toBe(200);
    }

    const response = await fetch(`${baseUrl}/sse`, {
      headers: { cookie: `Authorization=${sessionCookie}` },
    });

    expect(response.status).toBe(429);
    const body = (await response.json()) as ErrorResponse;
    expect(body.code).toBe('sse.tooManyConnections');
  });
});

async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('waitUntil: условие не выполнилось за отведённое время');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
