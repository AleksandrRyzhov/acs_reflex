import 'reflect-metadata';

import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type ErrorResponse, type JournalPage, setupZodLocale } from '@reflex/shared';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../app.module';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import { createE2eDatabase, type E2eDatabase } from '../../testing/e2e-database';
import { signLicense, type LicensePayload } from '../license/license.format';
import { PasswordService } from '../auth/password.service';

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
    { v: 1, id: 'LIC-TEST-JOURNAL-0001', hwid: DEV_HWID, issued: new Date().toISOString(), ...overrides },
    vendor.privateKey,
  );
}

describe('JournalController (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  let database: E2eDatabase;
  const passwordService = new PasswordService();

  beforeAll(async () => {
    database = await createE2eDatabase('journal');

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
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    await app.init();
    await app.listen(0);

    baseUrl = `${await app.getUrl()}/api`;
    prisma = moduleRef.get(PrismaService);

    const activationResponse = await fetch(`${baseUrl}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        licenseKey: issueKey(),
        login: 'admin-journal',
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
    await prisma.session.deleteMany();
    await prisma.userPermission.deleteMany();
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    // Не трогаем администратора, созданного в beforeAll — только операторов теста.
    await prisma.user.deleteMany({ where: { isSuperadmin: false } });
  });

  function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async function createSessionFor(userId: string): Promise<{ cookie: string }> {
    const token = randomUUID();
    await prisma.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        csrfToken: randomUUID(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    return { cookie: token };
  }

  async function createOperator(permissions: string[] = []): Promise<{ id: string }> {
    const user = await prisma.user.create({
      data: {
        login: `operator-journal-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: await passwordService.hash('Passw0rd!'),
        displayName: 'Тестовый оператор',
        isActive: true,
      },
    });
    if (permissions.length > 0) {
      await prisma.userPermission.createMany({
        data: permissions.map((permission) => ({ userId: user.id, permission })),
      });
    }
    return user;
  }

  it('GET /events без journal.view — 403 permission.denied', async () => {
    const operator = await createOperator();
    const { cookie } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/events`, {
      headers: { cookie: `Authorization=${cookie}` },
    });

    expect(response.status).toBe(403);
    expect(((await response.json()) as ErrorResponse).code).toBe('permission.denied');
  });

  it('GET /events с journal.view, но без users.view — не видит user.* события', async () => {
    const admin = await prisma.user.findFirstOrThrow({ where: { isSuperadmin: true } });
    const { cookie: adminCookie } = await createSessionFor(admin.id);

    // Событие user.created пишется реальной операцией — создаём оператора
    // через API, а не $executeRaw: так же, как оно появится в проде.
    const createResponse = await fetch(`${baseUrl}/users`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `Authorization=${adminCookie}`,
        origin: 'http://localhost:5173',
        'x-csrf-token': (await prisma.session.findFirstOrThrow({ where: { userId: admin.id } })).csrfToken,
      },
      body: JSON.stringify({
        login: `watched-${Date.now()}`,
        password: 'Passw0rd!',
        displayName: 'Наблюдаемый',
        permissions: [],
        isActive: true,
      }),
    });
    expect(createResponse.status).toBe(201);

    const viewer = await createOperator(['journal.view']);
    const { cookie } = await createSessionFor(viewer.id);

    const response = await fetch(`${baseUrl}/events`, {
      headers: { cookie: `Authorization=${cookie}` },
    });

    expect(response.status).toBe(200);
    const page = (await response.json()) as JournalPage;
    expect(page.items.some((item) => item.type.startsWith('user.'))).toBe(false);
  });

  it('GET /events с journal.view и users.view — видит user.* события', async () => {
    const admin = await prisma.user.findFirstOrThrow({ where: { isSuperadmin: true } });
    const { cookie: adminCookie } = await createSessionFor(admin.id);

    const createResponse = await fetch(`${baseUrl}/users`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `Authorization=${adminCookie}`,
        origin: 'http://localhost:5173',
        'x-csrf-token': (await prisma.session.findFirstOrThrow({ where: { userId: admin.id } })).csrfToken,
      },
      body: JSON.stringify({
        login: `watched2-${Date.now()}`,
        password: 'Passw0rd!',
        displayName: 'Наблюдаемый',
        permissions: [],
        isActive: true,
      }),
    });
    expect(createResponse.status).toBe(201);

    const viewer = await createOperator(['journal.view', 'users.view']);
    const { cookie } = await createSessionFor(viewer.id);

    const response = await fetch(`${baseUrl}/events`, {
      headers: { cookie: `Authorization=${cookie}` },
    });

    expect(response.status).toBe(200);
    const page = (await response.json()) as JournalPage;
    expect(page.items.some((item) => item.type === 'user.created')).toBe(true);
  });

  it('GET /events без периода не возвращает событие старше заданного по умолчанию диапазона', async () => {
    const viewer = await createOperator(['journal.view', 'users.view']);
    const { cookie } = await createSessionFor(viewer.id);

    await prisma.$executeRaw`
      INSERT INTO "events" (id, occurred_at, type, summary)
      VALUES (${randomUUID()}, ${new Date(Date.now() - 72 * 60 * 60_000)}, 'system.started', 'старое системное событие')
    `;

    const response = await fetch(`${baseUrl}/events`, {
      headers: { cookie: `Authorization=${cookie}` },
    });

    expect(response.status).toBe(200);
    const page = (await response.json()) as JournalPage;
    expect(page.items).toHaveLength(0);
  });
});
