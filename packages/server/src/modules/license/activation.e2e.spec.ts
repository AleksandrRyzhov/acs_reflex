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
import { LicenseService } from './license.service';
import { signLicense, type LicensePayload } from './license.format';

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
 */
@Controller('__guard-probe')
class GuardProbeController {
  @Get()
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
        new (class {
          readonly licensePublicKey = vendorPublicBase64;
          readonly nodeEnv = 'test';
          readonly isProduction = false;
          readonly isTest = true;
          readonly databaseUrl = database.databaseUrl;
          readonly port = 0;
          readonly devHwidFile = process.env.DEV_HWID_FILE ?? '.hwid.dev.json';
        })(),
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
    await prisma.accessGroupItem.deleteMany();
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
      // Название организации в ключе не передаётся — задаётся отдельно.
      expect(status.organization).toBeUndefined();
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
      expect(body.fieldErrors?.password).toContain('6 символов');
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
    /** Имитирует install-license.ts: лицензия есть, администратора нет. */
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
      await app.get(LicenseService).refresh();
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
        body: JSON.stringify({
          login: 'operator',
          password: 'Passw0rd!',
          passwordConfirm: 'Passw0rd!',
        }),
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
        body: JSON.stringify({
          login: 'operator',
          password: 'Passw0rd!',
          passwordConfirm: 'Passw0rd!',
        }),
      });

      const response = await fetch(`${baseUrl}/__guard-probe`);
      expect(response.status).toBe(200);
    });

    it('не позволяет настроить систему дважды', async () => {
      await installLicenseOnly();

      const body = JSON.stringify({
        login: 'operator',
        password: 'Passw0rd!',
        passwordConfirm: 'Passw0rd!',
      });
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
        body: JSON.stringify({
          login: 'operator',
          password: 'Passw0rd!',
          passwordConfirm: 'Passw0rd!',
        }),
      });
      const body = (await response.json()) as ErrorResponse;

      expect(body.code).toBe('license.notActivated');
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
