import 'reflect-metadata';

import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type ErrorResponse, setupZodLocale } from '@reflex/shared';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../app.module';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import { LicenseService } from '../license/license.service';
import { signLicense, type LicensePayload } from '../license/license.format';
import { PasswordService } from './password.service';

setupZodLocale();

// Отпечаток совпадает с .hwid.dev.json, который читает HwidService
// в режиме разработки.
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
    { v: 1, id: 'LIC-TEST-0001', hwid: DEV_HWID, issued: new Date().toISOString(), ...overrides },
    vendor.privateKey,
  );
}

function readCookie(response: Response, name: string): string | undefined {
  // undici объединяет несколько Set-Cookie в одну строку через запятую —
  // здесь на ответ приходит только cookie сессии, этого достаточно.
  const header = response.headers.get('set-cookie');
  if (!header) return undefined;
  const match = header.split(';').find((part) => part.trim().startsWith(`${name}=`));
  return match?.trim().slice(name.length + 1);
}

describe('AuthController (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  const passwordService = new PasswordService();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // Подменяем провайдер, а не process.env: ConfigModule читает .env
      // при старте, и переменная окружения его уже не переопределит.
      .overrideProvider(AppConfigService)
      .useValue(
        new (class {
          readonly licensePublicKey = vendorPublicBase64;
          readonly nodeEnv = 'test';
          readonly isProduction = false;
          readonly isTest = true;
          readonly databaseUrl = process.env.DATABASE_URL ?? '';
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

    // Активация нужна один раз: ActivationGuard закрывает /auth/login
    // на неактивированной системе. Bun запускает e2e-файлы параллельно
    // в одном процессе на одной БД, а лицензия — одна строка (id: 1):
    // activation.e2e.spec.ts пересоздаёт её перед каждым своим тестом,
    // так что POST /activation отсюда может застать её уже занятой
    // (license.alreadyActivated) или попасть под удаление в середине
    // запроса (500). В этом случае система всё равно активирована —
    // кем именно, не важно — и достаточно завести администратора
    // напрямую через Prisma, минуя эндпоинт активации.
    const activationResponse = await fetch(`${baseUrl}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        licenseKey: issueKey(),
        // Логин отличается от других e2e-файлов (activation.e2e.spec.ts):
        // одинаковый логин администратора дал бы гонку за уникальный индекс.
        login: `admin-auth-${Date.now()}`,
        password: 'Passw0rd!',
        passwordConfirm: 'Passw0rd!',
      }),
    });

    if (!activationResponse.ok) {
      const body = (await activationResponse.json()) as ErrorResponse;
      if (body.code !== 'license.alreadyActivated' && activationResponse.status !== 500) {
        throw new Error(`Активация не удалась: ${activationResponse.status} ${JSON.stringify(body)}`);
      }

      // Параллельный файл уже держит лицензию — подхватываем её состояние
      // и заводим своего администратора напрямую, без эндпоинта активации.
      await app.get(LicenseService).refresh();
      await prisma.user.create({
        data: {
          login: `admin-auth-${Date.now()}`,
          passwordHash: await passwordService.hash('Passw0rd!'),
          displayName: 'Test Administrator',
          isSuperadmin: true,
          isActive: true,
        },
      });
    }
  });

  afterAll(async () => {
    await cleanup();
    await app?.close();
  });

  beforeEach(async () => {
    await prisma.session.deleteMany();
    await prisma.loginAttempt.deleteMany();
  });

  afterEach(async () => {
    await prisma.session.deleteMany();
    await prisma.loginAttempt.deleteMany();
  });

  async function cleanup(): Promise<void> {
    await prisma.session.deleteMany();
    await prisma.loginAttempt.deleteMany();
    await prisma.userPermission.deleteMany();
    await prisma.user.deleteMany();
    await prisma.license.deleteMany();
  }

  async function createOperator(overrides: { isActive?: boolean } = {}) {
    return prisma.user.create({
      data: {
        login: `operator-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: await passwordService.hash('Passw0rd!'),
        displayName: 'Тестовый оператор',
        isActive: overrides.isActive ?? true,
      },
    });
  }

  it('верные логин и пароль ставят cookie сессии и возвращают csrfToken', async () => {
    const user = await createOperator();

    const response = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: user.login, password: 'Passw0rd!' }),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { csrfToken: string };
    expect(body.csrfToken).toBeString();
    // sessionId в тело не попадает — только в httpOnly cookie.
    expect(body).not.toHaveProperty('sessionId');

    const sessionCookie = readCookie(response, 'Authorization');
    expect(sessionCookie).toBeString();
    expect(response.headers.get('set-cookie')).toContain('HttpOnly');
  });

  it('неверный пароль отклоняется с auth.invalidCredentials и без cookie', async () => {
    const user = await createOperator();

    const response = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: user.login, password: 'НеверныйПароль1!' }),
    });

    expect(response.status).toBe(401);
    const body = (await response.json()) as ErrorResponse;
    expect(body.code).toBe('auth.invalidCredentials');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('отключённый пользователь отклоняется с auth.userDeactivated', async () => {
    const user = await createOperator({ isActive: false });

    const response = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: user.login, password: 'Passw0rd!' }),
    });

    expect(response.status).toBe(403);
    const body = (await response.json()) as ErrorResponse;
    expect(body.code).toBe('auth.userDeactivated');
  });

  it('/auth/me возвращает пользователя без passwordHash при валидной сессии', async () => {
    const user = await createOperator();

    const loginResponse = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: user.login, password: 'Passw0rd!' }),
    });
    const sessionCookie = readCookie(loginResponse, 'Authorization');

    const meResponse = await fetch(`${baseUrl}/auth/me`, {
      headers: { cookie: `Authorization=${sessionCookie}` },
    });

    expect(meResponse.status).toBe(200);
    const body = (await meResponse.json()) as Record<string, unknown>;
    expect(body.id).toBe(user.id);
    expect(body.login).toBe(user.login);
    expect(body).not.toHaveProperty('passwordHash');
  });

  it('/auth/me: у оператора без прав пустой массив permissions, а не отсутствие поля', async () => {
    const user = await createOperator();
    const { sessionCookie } = await createSession(user.id);

    const response = await fetch(`${baseUrl}/auth/me`, {
      headers: { cookie: `Authorization=${sessionCookie}` },
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { permissions: unknown };
    expect(body.permissions).toEqual([]);
  });

  it('/auth/me: право, выданное через implies, присутствует в ответе', async () => {
    const user = await createOperator();
    await prisma.userPermission.create({
      data: { userId: user.id, permission: 'personas.bulk' },
    });
    const { sessionCookie } = await createSession(user.id);

    const response = await fetch(`${baseUrl}/auth/me`, {
      headers: { cookie: `Authorization=${sessionCookie}` },
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { permissions: string[] };
    // personas.bulk → personas.update → personas.view — все три раскрыты.
    expect(body.permissions).toContain('personas.bulk');
    expect(body.permissions).toContain('personas.update');
    expect(body.permissions).toContain('personas.view');
  });

  it('/auth/me: суперадмин получает весь каталог прав', async () => {
    // Второго суперадмина завести нельзя (users_single_superadmin) —
    // используем администратора, созданного в beforeAll при активации.
    const admin = await prisma.user.findFirstOrThrow({ where: { isSuperadmin: true } });
    const { sessionCookie } = await createSession(admin.id);

    const response = await fetch(`${baseUrl}/auth/me`, {
      headers: { cookie: `Authorization=${sessionCookie}` },
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { permissions: string[]; isSuperadmin: boolean };
    expect(body.isSuperadmin).toBe(true);
    expect(body.permissions).toContain('users.delete');
    expect(body.permissions).toContain('personas.bulk');
    expect(body.permissions).toContain('journal.view');
  });

  it('/auth/me без сессии отклоняется с auth.sessionExpired', async () => {
    const response = await fetch(`${baseUrl}/auth/me`);

    expect(response.status).toBe(401);
    const body = (await response.json()) as ErrorResponse;
    expect(body.code).toBe('auth.sessionExpired');
  });

  it('logout без сессии отклоняется как неаутентифицированный запрос', async () => {
    const response = await fetch(`${baseUrl}/auth/logout`, { method: 'POST' });

    expect(response.status).toBe(401);
  });

  it('logout с валидной сессией и csrf-токеном снимает cookie', async () => {
    const user = await createOperator();

    const loginResponse = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: user.login, password: 'Passw0rd!' }),
    });
    const { csrfToken } = (await loginResponse.json()) as { csrfToken: string };
    const sessionCookie = readCookie(loginResponse, 'Authorization');

    const logoutResponse = await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: {
        cookie: `Authorization=${sessionCookie}`,
        origin: 'http://localhost:5173',
        'x-csrf-token': csrfToken,
      },
    });

    expect(logoutResponse.status).toBe(204);
    expect(await prisma.session.count()).toBe(0);
  });

  function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /**
   * Сессия в БД напрямую, минуя /auth/login — SessionGuard и CsrfGuard
   * проверяют куки и заголовок по данным из БД, реальный вход тут не нужен,
   * а RateLimitService считает попытки входа по IP в памяти процесса на
   * весь прогон тестов файла: лишний /auth/login мог бы исчерпать лимит.
   */
  async function createSession(userId: string) {
    const token = randomUUID();
    const csrfToken = randomUUID();
    const session = await prisma.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        csrfToken,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    return { session, sessionCookie: token, csrfToken };
  }

  it('/auth/sessions: свои сессии, чужая, несуществующая и текущая', async () => {
    const user = await createOperator();
    const other = await createOperator();

    const mine = await createSession(user.id);
    const myOtherSession = await createSession(user.id);
    const theirs = await createSession(other.id);

    const currentSessionId = mine.session.id;

    // Список: только свои сессии, текущая помечена, чувствительные поля не отданы.
    const listResponse = await fetch(`${baseUrl}/auth/sessions`, {
      headers: { cookie: `Authorization=${mine.sessionCookie}` },
    });
    expect(listResponse.status).toBe(200);
    const list = (await listResponse.json()) as Array<Record<string, unknown>>;
    expect(list).toHaveLength(2);
    for (const session of list) {
      expect(session).not.toHaveProperty('tokenHash');
      expect(session).not.toHaveProperty('csrfToken');
    }
    expect(list.filter((session) => session.current === true)).toHaveLength(1);

    // Закрытие чужой (другого пользователя) сессии → auth.sessionNotOwned.
    const revokeTheirs = await fetch(`${baseUrl}/auth/sessions/${theirs.session.id}`, {
      method: 'DELETE',
      headers: {
        cookie: `Authorization=${mine.sessionCookie}`,
        origin: 'http://localhost:5173',
        'x-csrf-token': mine.csrfToken,
      },
    });
    expect(revokeTheirs.status).toBe(403);
    expect(((await revokeTheirs.json()) as ErrorResponse).code).toBe('auth.sessionNotOwned');

    // Закрытие несуществующего id → common.notFound.
    const revokeMissing = await fetch(
      `${baseUrl}/auth/sessions/00000000-0000-0000-0000-000000000000`,
      {
        method: 'DELETE',
        headers: {
          cookie: `Authorization=${mine.sessionCookie}`,
          origin: 'http://localhost:5173',
          'x-csrf-token': mine.csrfToken,
        },
      },
    );
    expect(revokeMissing.status).toBe(404);
    expect(((await revokeMissing.json()) as ErrorResponse).code).toBe('common.notFound');

    // Закрытие текущей сессии этим методом запрещено (для этого logout).
    const revokeCurrent = await fetch(`${baseUrl}/auth/sessions/${currentSessionId}`, {
      method: 'DELETE',
      headers: {
        cookie: `Authorization=${mine.sessionCookie}`,
        origin: 'http://localhost:5173',
        'x-csrf-token': mine.csrfToken,
      },
    });
    expect(revokeCurrent.status).toBe(403);
    expect(((await revokeCurrent.json()) as ErrorResponse).code).toBe('auth.sessionNotOwned');
    expect(await prisma.session.findUnique({ where: { id: currentSessionId } })).not.toBeNull();

    // Другая своя сессия (myOtherSession) осталась нетронутой всеми этими вызовами.
    expect(
      await prisma.session.findUnique({ where: { id: myOtherSession.session.id } }),
    ).not.toBeNull();
  });
});
