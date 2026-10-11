import 'reflect-metadata';

import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type ActivationStatus, type ErrorResponse, setupZodLocale } from '@reflex/shared';
import { AppModule } from '../../app.module';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import { createE2eDatabase, type E2eDatabase } from '../../testing/e2e-database';
import { createTestAppConfig } from '../../testing/test-app-config';
import { Public } from '../access/access.decorators';
import { LicenseService } from './license.service';
import { signLicense, type LicensePayload } from './license.format';
import { issueSetupCode } from './setup-code';

setupZodLocale();

// Отпечаток совпадает с testing/test-hwid.json, который читает HwidService
// в тестах (createTestAppConfig).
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
    {
      v: 1,
      id: 'LIC-TEST-0001',
      hwid: DEV_HWID,
      issued: new Date().toISOString(),
      ...overrides,
    },
    vendor.privateKey,
  );
}

/**
 * Контроллер без @AllowWithoutLicense — представляет любой обычный
 * эндпоинт системы. На нём проверяется, что защита включена
 * по умолчанию, а не только на конкретных маршрутах.
 *
 * `@Public()` — чтобы проверялась только лицензия: сессия и права —
 * предмет матричного теста (access.matrix.e2e.spec.ts).
 */
@Controller('__guard-probe')
class GuardProbeController {
  @Get()
  @Public()
  probe(): { ok: true } {
    return { ok: true };
  }
}

describe('Активация системы (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  let database: E2eDatabase;

  beforeAll(async () => {
    // Своя схема Postgres: этот файл чистит лицензию и пользователей
    // перед каждым тестом, и в общей схеме это сносило бы данные
    // остальных e2e-файлов.
    database = await createE2eDatabase('activation');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [GuardProbeController],
    })
      // Подменяем провайдер, а не process.env: ConfigModule читает .env
      // при старте, и переменная окружения его уже не переопределит.
      // Тест не должен зависеть от ключа в локальном .env разработчика.
      .overrideProvider(AppConfigService)
      .useValue(
        createTestAppConfig({ databaseUrl: database.databaseUrl, licensePublicKey: vendorPublicBase64 }),
      )
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    await app.init();
    await app.listen(0);

    baseUrl = `${await app.getUrl()}/api`;
    prisma = moduleRef.get(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });

  beforeEach(async () => {
    await cleanup();
    // Состояние кэшируется в памяти — после очистки БД его надо перечитать.
    await app.get(LicenseService).refresh();
  });

  async function cleanup(): Promise<void> {
    await prisma.accessGroupZone.deleteMany();
    await prisma.accessGroup.deleteMany();
    await prisma.scheduleInterval.deleteMany();
    await prisma.schedule.deleteMany();
    await prisma.department.deleteMany();
    await prisma.position.deleteMany();
    await prisma.userPermission.deleteMany();
    await prisma.user.deleteMany();
    await prisma.license.deleteMany();
  }

  const validBody = {
    licenseKey: issueKey(),
    login: 'admin',
    password: 'Passw0rd!',
    passwordConfirm: 'Passw0rd!',
  };

  describe('до активации', () => {
    it('сообщает, что система не активирована, и отдаёт отпечаток', async () => {
      const response = await fetch(`${baseUrl}/activation/status`);
      const status = (await response.json()) as ActivationStatus;

      expect(response.status).toBe(200);
      expect(status.stage).toBe('activation');
      expect(status.activated).toBe(false);
      // Отпечаток нужен, чтобы заказчик сообщил его вендору.
      expect(status.hwid?.display).toBe(
        `${DEV_HWID.cpuSerial}|${DEV_HWID.mac}|${DEV_HWID.sdCid}`,
      );
    });

    it('закрывает эндпоинты без пометки AllowWithoutLicense', async () => {
      // Проверяется на существующем маршруте: guard выполняется после
      // маршрутизации, поэтому на несуществующем пути был бы обычный 404
      // и защита осталась бы непроверенной.
      const response = await fetch(`${baseUrl}/__guard-probe`);
      const body = (await response.json()) as ErrorResponse;

      expect(response.status).toBe(403);
      expect(body.code).toBe('license.notActivated');
    });

    it('оставляет health-check доступным', async () => {
      // systemd должен видеть живость процесса до активации.
      const response = await fetch(`${baseUrl}/health`);
      expect(response.status).toBe(200);
    });
  });

  describe('активация', () => {
    it('принимает корректный ключ и создаёт начальные данные', async () => {
      const response = await fetch(`${baseUrl}/activation`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(validBody),
      });

      expect(response.status).toBe(204);

      const status = (await (await fetch(`${baseUrl}/activation/status`)).json()) as ActivationStatus;
      expect(status.activated).toBe(true);
      // Активированная система не публикует отпечаток.
      expect(status.hwid).toBeUndefined();

      // Главный администратор создан и может войти.
      const admin = await prisma.user.findUnique({ where: { login: 'admin' } });
      expect(admin?.isSuperadmin).toBe(true);
      expect(await Bun.password.verify('Passw0rd!', admin!.passwordHash)).toBe(true);

      // Справочники засеяны — первого сотрудника можно завести сразу.
      expect(await prisma.department.count()).toBeGreaterThan(0);
      expect(await prisma.position.count()).toBeGreaterThan(0);
      expect(await prisma.accessGroup.count()).toBe(1);

      // Расписание 24/7 покрывает все семь дней целиком.
      const schedule = await prisma.schedule.findUnique({
        where: { name: '24/7' },
        include: { intervals: true },
      });
      expect(schedule?.intervals).toHaveLength(7);
      expect(schedule?.intervals.every((i) => i.startMinute === 0 && i.endMinute === 1440)).toBe(true);
    });

    it('открывает остальные эндпоинты после активации', async () => {
      await activate();

      const response = await fetch(`${baseUrl}/__guard-probe`);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    });

    it('отвергает ключ, выданный для другого оборудования', async () => {
      const foreignKey = issueKey({
        hwid: { cpuSerial: 'чужой', mac: 'чужой', sdCid: 'чужой' },
      });

      const body = await postActivation({ ...validBody, licenseKey: foreignKey });

      expect(body.code).toBe('license.hardwareMismatch');
      // Неудачная активация не должна оставлять следов.
      expect(await prisma.user.count()).toBe(0);
    });

    it('отвергает повреждённый ключ', async () => {
      const body = await postActivation({ ...validBody, licenseKey: 'испорченный.ключ' });
      expect(body.code).toBe('license.invalidKey');
    });

    it('отвергает ключ, подписанный чужим приватным ключом', async () => {
      const attacker = generateKeyPairSync('ed25519');
      const forged = signLicense(
        { v: 1, id: 'FAKE', hwid: DEV_HWID, issued: new Date().toISOString() },
        attacker.privateKey,
      );

      const body = await postActivation({ ...validBody, licenseKey: forged });
      expect(body.code).toBe('license.invalidKey');
    });

    it('не позволяет активировать повторно', async () => {
      await activate();

      const body = await postActivation(validBody);
      expect(body.code).toBe('license.alreadyActivated');
      // Второго администратора не появилось.
      expect(await prisma.user.count()).toBe(1);
    });

    it('проверяет совпадение паролей', async () => {
      const body = await postActivation({ ...validBody, passwordConfirm: 'другой' });

      expect(body.code).toBe('common.validation');
      expect(body.fieldErrors?.passwordConfirm).toBe('Пароли не совпадают');
    });

    it('требует пароль достаточной длины', async () => {
      const body = await postActivation({
        ...validBody,
        password: 'abc',
        passwordConfirm: 'abc',
      });

      expect(body.code).toBe('common.validation');
      expect(body.fieldErrors?.password).toContain('8 символов');
    });

    it('не сохраняет пароль в открытом виде', async () => {
      await activate();

      const admin = await prisma.user.findUnique({ where: { login: 'admin' } });
      expect(admin?.passwordHash).not.toContain('Passw0rd!');
      // Bun.password.hash по умолчанию использует argon2id.
      expect(admin?.passwordHash).toStartWith('$argon2id$');
    });

    it('откатывает всё при ошибке в середине активации', async () => {
      // Занимаем логин так, чтобы создание администратора упало
      // уже после успешной проверки и записи лицензии.
      await prisma.user.create({
        data: { login: 'admin', passwordHash: 'x', displayName: 'Занято' },
      });

      const response = await fetch(`${baseUrl}/activation`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(validBody),
      });

      expect(response.status).toBeGreaterThanOrEqual(400);
      // Ключевой инвариант: система с лицензией, но без администратора
      // была бы недоступна никому.
      expect(await prisma.license.count()).toBe(0);
      expect(await prisma.position.count()).toBe(0);
    });
  });

  describe('фабричное устройство (лицензия записана на производстве)', () => {
    /** Код настройки последнего installLicenseOnly — «наклейка» устройства. */
    let setupCode = '';

    /** Имитирует install-license.ts: лицензия и код настройки есть, администратора нет. */
    async function installLicenseOnly(): Promise<void> {
      await prisma.license.create({
        data: {
          id: 1,
          licenseKey: issueKey(),
          licenseId: 'LIC-TEST-FACTORY',
          hwidCpuSerial: DEV_HWID.cpuSerial,
          hwidMac: DEV_HWID.mac,
          hwidSdCid: DEV_HWID.sdCid,
        },
      });
      const issued = await issueSetupCode(prisma);
      if (issued.kind !== 'issued') throw new Error(`код настройки не выпущен: ${issued.kind}`);
      setupCode = issued.code;
      await app.get(LicenseService).refresh();
    }

    function setupBody(overrides: Record<string, unknown> = {}): string {
      return JSON.stringify({ setupCode, login: 'operator', password: 'Passw0rd!', passwordConfirm: 'Passw0rd!', ...overrides });
    }

    it('сообщает этап setup: нужен только администратор', async () => {
      await installLicenseOnly();

      const status = (await (
        await fetch(`${baseUrl}/activation/status`)
      ).json()) as ActivationStatus;

      expect(status.stage).toBe('setup');
      expect(status.activated).toBe(true);
      // Код оборудования на этом экране не нужен — ключ уже внутри.
      expect(status.hwid).toBeUndefined();
    });

    it('не отвечает на обычные запросы до создания администратора', async () => {
      await installLicenseOnly();

      const response = await fetch(`${baseUrl}/__guard-probe`);
      const body = (await response.json()) as ErrorResponse;

      // Иначе данные можно было бы менять вообще без учётной записи.
      expect(response.status).toBe(403);
      expect(body.code).toBe('license.setupRequired');
    });

    it('создаёт администратора и справочники без ключа', async () => {
      await installLicenseOnly();

      const response = await fetch(`${baseUrl}/activation/setup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: setupBody(),
      });

      expect(response.status).toBe(204);

      const admin = await prisma.user.findUnique({ where: { login: 'operator' } });
      expect(admin?.isSuperadmin).toBe(true);

      // Справочники засеяны той же транзакцией — сотрудника можно
      // завести сразу.
      expect(await prisma.department.count()).toBeGreaterThan(0);
      expect(await prisma.accessGroup.count()).toBe(1);

      const status = (await (
        await fetch(`${baseUrl}/activation/status`)
      ).json()) as ActivationStatus;
      expect(status.stage).toBe('ready');
    });

    it('открывает систему после настройки', async () => {
      await installLicenseOnly();
      await fetch(`${baseUrl}/activation/setup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: setupBody(),
      });

      const response = await fetch(`${baseUrl}/__guard-probe`);
      expect(response.status).toBe(200);
    });

    it('не позволяет настроить систему дважды', async () => {
      await installLicenseOnly();

      const body = setupBody();
      const headers = { 'content-type': 'application/json' };

      await fetch(`${baseUrl}/activation/setup`, { method: 'POST', headers, body });
      const second = await fetch(`${baseUrl}/activation/setup`, { method: 'POST', headers, body });

      expect(second.status).toBe(409);
      expect(await prisma.user.count()).toBe(1);
    });

    it('отказывает в настройке без лицензии', async () => {
      const response = await fetch(`${baseUrl}/activation/setup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: setupBody({ setupCode: 'ABCD-EFGH-JKMN' }),
      });
      const body = (await response.json()) as ErrorResponse;

      expect(body.code).toBe('license.notActivated');
    });

    it('без кода настройки администратор не создаётся — первый в сети систему не займёт', async () => {
      await installLicenseOnly();

      const missing = await fetch(`${baseUrl}/activation/setup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ login: 'intruder', password: 'Passw0rd!', passwordConfirm: 'Passw0rd!' }),
      });
      expect(missing.status).toBe(400);
      expect(((await missing.json()) as ErrorResponse).fieldErrors?.setupCode).toBeDefined();

      const wrong = await fetch(`${baseUrl}/activation/setup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: setupBody({ setupCode: 'ZZZZ-ZZZZ-ZZZZ', login: 'intruder' }),
      });
      const body = (await wrong.json()) as ErrorResponse;
      expect(wrong.status).toBe(403);
      expect(body.code).toBe('license.setupCodeInvalid');
      expect(body.fieldErrors?.setupCode).toBeDefined();
      expect(await prisma.user.count()).toBe(0);
    });

    it('код принимается без дефисов, в нижнем регистре, с O вместо 0 — и гасится после настройки', async () => {
      await installLicenseOnly();
      const typed = setupCode.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o');

      const response = await fetch(`${baseUrl}/activation/setup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: setupBody({ setupCode: typed }),
      });
      expect(response.status).toBe(204);

      expect((await prisma.license.findUniqueOrThrow({ where: { id: 1 } })).setupCodeHash).toBeNull();
      const activated = await prisma.event.findFirst({ where: { type: 'system.activated' } });
      expect(activated?.actorLoginSnapshot).toBe('operator');
    });

    it('лицензия без выпущенного кода — license.setupCodeMissing', async () => {
      await installLicenseOnly();
      await prisma.license.update({ where: { id: 1 }, data: { setupCodeHash: null } });

      const response = await fetch(`${baseUrl}/activation/setup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: setupBody(),
      });
      expect(((await response.json()) as ErrorResponse).code).toBe('license.setupCodeMissing');
    });
  });

  describe('замена ключа и ограниченный режим (ADR-0027)', () => {
    /** Оборудование сменилось целиком — как SD-карта в чужой плате. */
    async function breakHardwareMatch(): Promise<void> {
      await prisma.license.update({ where: { id: 1 }, data: { hwidCpuSerial: 'старая', hwidMac: 'старая', hwidSdCid: 'старая' } });
      await app.get(LicenseService).refresh();
    }

    async function status(): Promise<ActivationStatus> {
      return (await (await fetch(`${baseUrl}/activation/status`)).json()) as ActivationStatus;
    }

    async function replace(licenseKey: string): Promise<Response> {
      return fetch(`${baseUrl}/activation/replace`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ licenseKey }),
      });
    }

    it('другое оборудование — не страница активации, а ограниченный режим с кодом оборудования', async () => {
      await activate();
      await breakHardwareMatch();

      const current = await status();
      expect(current.stage).toBe('ready');
      expect(current.restricted).toBe(true);
      expect(current.hwid?.display).toBe(`${DEV_HWID.cpuSerial}|${DEV_HWID.mac}|${DEV_HWID.sdCid}`);

      // Обычный маршрут на чтение открыт, изменение — license.restricted.
      expect((await fetch(`${baseUrl}/__guard-probe`)).status).toBe(200);
      const create = await fetch(`${baseUrl}/positions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(((await create.json()) as ErrorResponse).code).toBe('license.restricted');
    });

    it('новый ключ на это оборудование снимает ограничение, данные остаются, замена в журнале', async () => {
      await activate();
      await breakHardwareMatch();

      const response = await replace(issueKey({ id: 'LIC-TEST-REPLACED' }));
      expect(response.status).toBe(204);

      const current = await status();
      expect(current.restricted).toBe(false);
      expect(current.activated).toBe(true);
      expect(current.hwid).toBeUndefined();
      expect(await prisma.user.count({ where: { login: 'admin', isSuperadmin: true } })).toBe(1);
      expect((await prisma.license.findUniqueOrThrow({ where: { id: 1 } })).licenseId).toBe('LIC-TEST-REPLACED');
      expect(await prisma.event.count({ where: { type: 'system.licenseReplaced' } })).toBe(1);
    });

    it('ключ на чужое оборудование ограничение не снимает', async () => {
      await activate();
      await breakHardwareMatch();

      const response = await replace(issueKey({ hwid: { cpuSerial: 'чужой', mac: 'чужой', sdCid: 'чужой' } }));
      expect(((await response.json()) as ErrorResponse).code).toBe('license.hardwareMismatch');
      expect((await status()).restricted).toBe(true);
    });

    it('действующую лицензию заменить нельзя — license.notReplaceable', async () => {
      await activate();

      const response = await replace(issueKey({ id: 'LIC-TEST-OTHER' }));
      expect(response.status).toBe(409);
      expect(((await response.json()) as ErrorResponse).code).toBe('license.notReplaceable');
    });

    it('grace-период истекает на ходу, без перезапуска: состояние считается при каждом запросе', async () => {
      await activate();
      // 2 из 3: сменилась SD-карта, «замена» замечена 15 дней назад.
      await prisma.license.update({
        where: { id: 1 },
        data: { hwidSdCid: 'старая-карта', degradedSince: new Date(Date.now() - 15 * 86_400_000) },
      });
      await app.get(LicenseService).refresh();

      const current = await status();
      expect(current.degraded).toBe(true);
      expect(current.restricted).toBe(true);
      expect(current.hwid).toBeDefined();
    });

    it('лицензия не подходит, а администратора нет — этап relicense, после ключа — setup', async () => {
      await prisma.license.create({
        data: { id: 1, licenseKey: issueKey(), licenseId: 'LIC-OLD', hwidCpuSerial: 'старая', hwidMac: 'старая', hwidSdCid: 'старая' },
      });
      await app.get(LicenseService).refresh();
      expect((await status()).stage).toBe('relicense');

      expect((await replace(issueKey({ id: 'LIC-NEW' }))).status).toBe(204);
      expect((await status()).stage).toBe('setup');
    });
  });

  async function activate(): Promise<void> {
    const response = await fetch(`${baseUrl}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validBody),
    });
    expect(response.status).toBe(204);
  }

  async function postActivation(body: unknown): Promise<ErrorResponse> {
    const response = await fetch(`${baseUrl}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return (await response.json()) as ErrorResponse;
  }
});
