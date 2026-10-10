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
import { createTestAppConfig } from '../../testing/test-app-config';
import { signLicense, type LicensePayload } from '../license/license.format';
import { testPasswordHash } from '../../testing/test-password';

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
    { v: 1, id: 'LIC-TEST-USERS-0001', hwid: DEV_HWID, issued: new Date().toISOString(), ...overrides },
    vendor.privateKey,
  );
}

describe('UsersController (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  let superadminId: string;
  let database: E2eDatabase;

  beforeAll(async () => {
    // Своя схема Postgres: лицензия (id: 1) и суперадмин в проекте
    // существуют в единственном экземпляре, и в общей схеме этот файл
    // делил бы их с остальными e2e-файлами.
    database = await createE2eDatabase('users');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppConfigService)
      .useValue(
        createTestAppConfig({ databaseUrl: database.databaseUrl, licensePublicKey: vendorPublicBase64 }),
      )
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    await app.init();
    await app.listen(0);

    baseUrl = `${await app.getUrl()}/api`;
    prisma = moduleRef.get(PrismaService);

    // Активация нужна один раз, по образцу auth.controller.e2e.spec.ts.
    const activationResponse = await fetch(`${baseUrl}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        licenseKey: issueKey(),
        login: 'admin-users',
        password: 'Passw0rd!',
        passwordConfirm: 'Passw0rd!',
      }),
    });

    if (!activationResponse.ok) {
      const body = (await activationResponse.json()) as ErrorResponse;
      throw new Error(`Активация не удалась: ${activationResponse.status} ${JSON.stringify(body)}`);
    }

    const superadmin = await prisma.user.findFirstOrThrow({ where: { isSuperadmin: true } });
    superadminId = superadmin.id;
  });

  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });

  afterEach(async () => {
    await prisma.session.deleteMany();
    await prisma.userPermission.deleteMany();
    // Не трогаем администратора, созданного в beforeAll — только операторов теста.
    await prisma.user.deleteMany({ where: { isSuperadmin: false } });
  });

  function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** Сессия в БД напрямую, минуя /auth/login — см. auth.controller.e2e.spec.ts. */
  async function createSessionFor(userId: string): Promise<{ cookie: string; csrfToken: string }> {
    const token = randomUUID();
    const csrfToken = randomUUID();
    await prisma.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        csrfToken,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    return { cookie: token, csrfToken };
  }

  async function createOperator(permissions: string[] = []): Promise<{ id: string }> {
    const user = await prisma.user.create({
      data: {
        login: `operator-users-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: await testPasswordHash(),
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

  function mutationHeaders(cookie: string, csrfToken: string) {
    return {
      'content-type': 'application/json',
      cookie: `Authorization=${cookie}`,
      origin: 'http://localhost:5173',
      'x-csrf-token': csrfToken,
    };
  }

  it('GET /users без users.view — 403 permission.denied', async () => {
    const operator = await createOperator();
    const { cookie } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users`, { headers: { cookie: `Authorization=${cookie}` } });

    expect(response.status).toBe(403);
    expect(((await response.json()) as ErrorResponse).code).toBe('permission.denied');
  });

  it('GET /users с users.view — 200', async () => {
    const operator = await createOperator(['users.view']);
    const { cookie } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users`, { headers: { cookie: `Authorization=${cookie}` } });

    expect(response.status).toBe(200);
    const body = (await response.json()) as Array<Record<string, unknown>>;
    for (const item of body) {
      expect(item).not.toHaveProperty('passwordHash');
    }
  });

  it('GET /users/:id без users.view — 403 permission.denied', async () => {
    const operator = await createOperator();
    const target = await createOperator();
    const { cookie } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users/${target.id}`, {
      headers: { cookie: `Authorization=${cookie}` },
    });

    expect(response.status).toBe(403);
    expect(((await response.json()) as ErrorResponse).code).toBe('permission.denied');
  });

  it('POST /users без users.create — 403 permission.denied', async () => {
    const operator = await createOperator();
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users`, {
      method: 'POST',
      headers: mutationHeaders(cookie, csrfToken),
      body: JSON.stringify({
        login: `new-${Date.now()}`,
        password: 'Passw0rd!',
        displayName: 'Новый',
        permissions: [],
        isActive: true,
      }),
    });

    expect(response.status).toBe(403);
    expect(((await response.json()) as ErrorResponse).code).toBe('permission.denied');
  });

  it('POST /users с users.create, но с превышением прав — 409 permission.notSubset', async () => {
    const operator = await createOperator(['users.create']);
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users`, {
      method: 'POST',
      headers: mutationHeaders(cookie, csrfToken),
      body: JSON.stringify({
        login: `new-${Date.now()}`,
        password: 'Passw0rd!',
        displayName: 'Новый',
        permissions: ['users.delete'],
        isActive: true,
      }),
    });

    expect(response.status).toBe(409);
    expect(((await response.json()) as ErrorResponse).code).toBe('permission.notSubset');
  });

  it('PATCH /users/:id без users.update — 403 permission.denied', async () => {
    const operator = await createOperator();
    const target = await createOperator();
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users/${target.id}`, {
      method: 'PATCH',
      headers: mutationHeaders(cookie, csrfToken),
      body: JSON.stringify({ displayName: 'Изменено' }),
    });

    expect(response.status).toBe(403);
    expect(((await response.json()) as ErrorResponse).code).toBe('permission.denied');
  });

  it('POST /users/:id/password без users.update — 403 permission.denied', async () => {
    const operator = await createOperator();
    const target = await createOperator();
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users/${target.id}/password`, {
      method: 'POST',
      headers: mutationHeaders(cookie, csrfToken),
      body: JSON.stringify({ password: 'NewPassw0rd!' }),
    });

    expect(response.status).toBe(403);
    expect(((await response.json()) as ErrorResponse).code).toBe('permission.denied');
  });

  it('DELETE /users/:id без users.delete — 403 permission.denied', async () => {
    const operator = await createOperator();
    const target = await createOperator();
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users/${target.id}`, {
      method: 'DELETE',
      headers: mutationHeaders(cookie, csrfToken),
    });

    expect(response.status).toBe(403);
    expect(((await response.json()) as ErrorResponse).code).toBe('permission.denied');
  });

  it('DELETE /users/:id с users.delete — 204 и пользователь удалён', async () => {
    const operator = await createOperator(['users.delete']);
    const target = await createOperator();
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users/${target.id}`, {
      method: 'DELETE',
      headers: mutationHeaders(cookie, csrfToken),
    });

    expect(response.status).toBe(204);
    expect(await prisma.user.findUnique({ where: { id: target.id } })).toBeNull();
  });

  it('PATCH /users/:id чужим оператором с users.update на суперадмина — 403 permission.superadminProtected', async () => {
    const operator = await createOperator(['users.update']);
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users/${superadminId}`, {
      method: 'PATCH',
      headers: mutationHeaders(cookie, csrfToken),
      body: JSON.stringify({ displayName: 'Взлом' }),
    });

    expect(response.status).toBe(403);
    expect(((await response.json()) as ErrorResponse).code).toBe('permission.superadminProtected');
  });

  it('POST /users/:id/password чужим оператором с users.update на суперадмина — 403 permission.superadminProtected', async () => {
    const operator = await createOperator(['users.update']);
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users/${superadminId}/password`, {
      method: 'POST',
      headers: mutationHeaders(cookie, csrfToken),
      body: JSON.stringify({ password: 'NewPassw0rd!' }),
    });

    expect(response.status).toBe(403);
    expect(((await response.json()) as ErrorResponse).code).toBe('permission.superadminProtected');
  });

  it('DELETE /users/:id на суперадмина — 403 permission.superadminProtected, даже с users.delete', async () => {
    const operator = await createOperator(['users.delete']);
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users/${superadminId}`, {
      method: 'DELETE',
      headers: mutationHeaders(cookie, csrfToken),
    });

    expect(response.status).toBe(403);
    expect(((await response.json()) as ErrorResponse).code).toBe('permission.superadminProtected');
    expect(await prisma.user.findUnique({ where: { id: superadminId } })).not.toBeNull();
  });

  it('POST /users с isSuperadmin в теле — поле отбрасывается, второй суперадмин не создаётся', async () => {
    const operator = await createOperator(['users.create']);
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users`, {
      method: 'POST',
      headers: mutationHeaders(cookie, csrfToken),
      body: JSON.stringify({
        login: `wannabe-admin-${Date.now()}`,
        password: 'Passw0rd!',
        displayName: 'Претендент',
        permissions: [],
        isActive: true,
        isSuperadmin: true,
      }),
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as { isSuperadmin: boolean };
    expect(body.isSuperadmin).toBe(false);
  });

  it('без сессии любой эндпоинт — 401 auth.sessionExpired', async () => {
    const response = await fetch(`${baseUrl}/users`);

    expect(response.status).toBe(401);
    expect(((await response.json()) as ErrorResponse).code).toBe('auth.sessionExpired');
  });

  it('эскалация закрыта: users.update не сбрасывает пароль учётке с правами шире — вход под ней не удаётся', async () => {
    const helpdesk = await createOperator(['users.view', 'users.update']);
    const chief = await createOperator(['devices.control', 'devices.manage', 'users.create']);
    const { cookie, csrfToken } = await createSessionFor(helpdesk.id);

    const reset = await fetch(`${baseUrl}/users/${chief.id}/password`, {
      method: 'POST',
      headers: mutationHeaders(cookie, csrfToken),
      body: JSON.stringify({ password: 'Hacked-Passw0rd' }),
    });
    expect(reset.status).toBe(403);
    const error = (await reset.json()) as ErrorResponse;
    expect(error.code).toBe('permission.targetExceedsOwn');
    expect(error.params?.userId).toBe(chief.id);

    const chiefLogin = (await prisma.user.findUniqueOrThrow({ where: { id: chief.id } })).login;
    const login = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: chiefLogin, password: 'Hacked-Passw0rd' }),
    });
    expect(login.status).toBe(401);
  });

  it('POST /users/me/password — любой вошедший меняет свой пароль с текущим, без users.update', async () => {
    const operator = await createOperator();
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const wrong = await fetch(`${baseUrl}/users/me/password`, {
      method: 'POST',
      headers: mutationHeaders(cookie, csrfToken),
      body: JSON.stringify({ currentPassword: 'не тот', password: 'NewPassw0rd!' }),
    });
    expect(wrong.status).toBe(422);
    const error = (await wrong.json()) as ErrorResponse;
    expect(error.code).toBe('auth.currentPasswordInvalid');
    expect(error.fieldErrors?.currentPassword).toBeDefined();

    const ok = await fetch(`${baseUrl}/users/me/password`, {
      method: 'POST',
      headers: mutationHeaders(cookie, csrfToken),
      body: JSON.stringify({ currentPassword: 'Passw0rd!', password: 'NewPassw0rd!' }),
    });
    expect(ok.status).toBe(204);

    // Текущая сессия осталась рабочей.
    const me = await fetch(`${baseUrl}/auth/me`, { headers: { cookie: `Authorization=${cookie}` } });
    expect(me.status).toBe(200);
  });

  it('POST /users/:id/password на себя — 422 user.ownPasswordViaProfile', async () => {
    const operator = await createOperator(['users.update']);
    const { cookie, csrfToken } = await createSessionFor(operator.id);

    const response = await fetch(`${baseUrl}/users/${operator.id}/password`, {
      method: 'POST',
      headers: mutationHeaders(cookie, csrfToken),
      body: JSON.stringify({ password: 'NewPassw0rd!' }),
    });

    expect(response.status).toBe(422);
    expect(((await response.json()) as ErrorResponse).code).toBe('user.ownPasswordViaProfile');
  });
});
