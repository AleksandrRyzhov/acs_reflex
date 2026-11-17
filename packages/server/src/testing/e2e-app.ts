import { TEST_CATALOG_MODEL } from './catalog-model';
import 'reflect-metadata';

import { createHash, generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto';
import type { INestApplication, Type } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { type ErrorResponse, setupZodLocale } from '@reflex/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';
import { signLicense, type LicensePayload } from '../modules/license/license.format';
import { createE2eDatabase, type E2eDatabase, type TestDatabaseOptions } from './e2e-database';
import { createTestAppConfig, type TestAppConfig } from './test-app-config';
import { testPasswordHash } from './test-password';

/** Отпечаток совпадает с testing/test-hwid.json, который читает HwidService в тестах (TEST_HWID_FILE). */
const DEV_HWID = {
  cpuSerial: '10000000abcd1234',
  mac: 'dc:a6:32:11:22:33',
  sdCid: '035344534c33324780a1b2c3d400e1f2',
};

export interface E2eResponse<T = unknown> {
  readonly status: number;
  readonly body: T;
}

/** HTTP-клиент от имени одного пользователя (с сессией или без неё). */
export interface E2eClient {
  get<T = unknown>(path: string, query?: Record<string, string>): Promise<E2eResponse<T>>;
  post<T = unknown>(path: string, body?: unknown): Promise<E2eResponse<T>>;
  put<T = unknown>(path: string, body?: unknown): Promise<E2eResponse<T>>;
  patch<T = unknown>(path: string, body?: unknown): Promise<E2eResponse<T>>;
  delete<T = unknown>(path: string): Promise<E2eResponse<T>>;
  /** Для случаев, не покрытых остальными методами (загрузка файлов на шаге 68). */
  raw(path: string, init?: RequestInit): Promise<Response>;
}

export interface E2eApp {
  readonly prisma: PrismaService;
  /** Клиент от имени суперадмина, созданного при активации. */
  superadmin(): E2eClient;
  /** Клиент от имени нового оператора с заданными правами. */
  operator(permissions?: string[]): Promise<E2eClient>;
  /** Клиент с новой сессией уже существующего пользователя (например, после `restart`). */
  clientOf(userId: string): Promise<E2eClient>;
  /** Клиент без сессии. */
  anonymous(): E2eClient;
  /**
   * Провайдер приложения — для публичных методов фоновых служб
   * (`DeviceSupervisor.runOnce()`), которые тест зовёт вместо таймера;
   * строка или символ — провайдер под DI-токеном (`OUTBOX_POKER`), тип тогда указывает тест.
   */
  get<T>(type: Type<T> | string | symbol): T;
  /**
   * Перезапуск сервера на той же базе (ADR-0052: «выключить → включить»): закрывает
   * это приложение, не удаляя базу, и поднимает новое с прежней лицензией, без
   * повторной активации. `config` дополняет прежние переопределения. Прежний объект
   * после вызова не использовать; `close()` нового удалит базу.
   */
  restart(config?: Partial<TestAppConfig>): Promise<E2eApp>;
  /** Закрывает приложение и удаляет базу файла. Вызывать в afterAll. */
  close(): Promise<void>;
}

export { TEST_CATALOG_MODEL };

/**
 * `POST /devices` без модели — с моделью по умолчанию: тестам, которые не
 * о справочнике, модель неважна. Тест без модели передаёт
 * `catalogModel: undefined` — поле не уходит в запрос.
 */
function withDefaults(path: string, body: unknown): unknown {
  if (path !== '/devices' || typeof body !== 'object' || body === null || 'catalogModel' in body) return body;
  return { catalogModel: TEST_CATALOG_MODEL, ...body };
}

/** Ключи вендора лицензий теста: перезапуск подписывает ими же. */
type VendorKeys = { publicKey: KeyObject; privateKey: KeyObject };

export interface CreateE2eAppOptions extends TestDatabaseOptions {
  readonly config?: Partial<TestAppConfig>;
  readonly override?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
}

/**
 * Поднимает приложение для e2e-теста модуля одной строкой: своя база
 * Postgres, активация лицензии, суперадмин, готовые клиенты.
 *
 * ```ts
 * const e2e = await createE2eApp('devices');
 * const viewer = await e2e.operator(['devices.view']);
 * const res = await viewer.post('/devices', { name: 'Проходная 1' });
 * await e2e.close();
 * ```
 */
export async function createE2eApp(label: string, options: CreateE2eAppOptions = {}): Promise<E2eApp> {
  // Русские сообщения валидации по умолчанию, как в main.ts — иначе
  // fieldErrors в e2e будут английскими, а в боевом сервере русскими.
  setupZodLocale();

  // Своя база Postgres: лицензия (id: 1) и суперадмин в проекте
  // существуют в единственном экземпляре и не могут делиться между файлами.
  const database: E2eDatabase = await createE2eDatabase(label, { durable: options.durable });

  const vendor = generateKeyPairSync('ed25519');
  return bootE2eApp(label, options, database, vendor, true);
}

async function bootE2eApp(
  label: string,
  options: CreateE2eAppOptions,
  database: E2eDatabase,
  vendor: VendorKeys,
  activate: boolean,
): Promise<E2eApp> {
  const vendorPublicBase64 = (vendor.publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString(
    'base64',
  );

  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AppConfigService)
    .useValue(
      createTestAppConfig(
        { databaseUrl: database.databaseUrl, licensePublicKey: vendorPublicBase64 },
        options.config,
      ),
    );

  if (options.override) {
    builder = options.override(builder);
  }

  const moduleRef = await builder.compile();

  const app: INestApplication = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  await app.listen(0);

  const baseUrl = `${await app.getUrl()}/api`;
  const prisma = moduleRef.get(PrismaService);

  // Перезапуск (`restart`) — лицензия и суперадмин уже в базе, подпись того же ключа.
  if (activate) await activateLicense(baseUrl, label, vendor);

  const superadminUser = await prisma.user.findFirstOrThrow({ where: { isSuperadmin: true } });

  function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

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

  function buildClient(session?: { cookie: string; csrfToken: string }): E2eClient {
    async function raw(path: string, init: RequestInit = {}): Promise<Response> {
      const headers = new Headers(init.headers);
      if (session) {
        headers.set('cookie', `Authorization=${session.cookie}`);
        // Изменяющий запрос через raw (загрузка файла, шаг 68) — с тем же
        // Origin и CSRF-токеном, что у put/post, если тест не задал свои.
        const method = (init.method ?? 'GET').toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') {
          if (!headers.has('origin')) headers.set('origin', 'http://localhost:5173');
          if (!headers.has('x-csrf-token')) headers.set('x-csrf-token', session.csrfToken);
        }
      }
      return fetch(`${baseUrl}${path}`, { ...init, headers });
    }

    async function parse<T>(response: Response): Promise<E2eResponse<T>> {
      const body = response.status === 204 ? undefined : ((await response.json()) as T);
      return { status: response.status, body: body as T };
    }

    function mutationHeaders(): Record<string, string> {
      if (!session) return { 'content-type': 'application/json' };
      return {
        'content-type': 'application/json',
        origin: 'http://localhost:5173',
        'x-csrf-token': session.csrfToken,
      };
    }

    return {
      async get<T>(path: string, query?: Record<string, string>): Promise<E2eResponse<T>> {
        const search = query ? `?${new URLSearchParams(query).toString()}` : '';
        return parse<T>(await raw(`${path}${search}`));
      },
      async post<T>(path: string, body?: unknown): Promise<E2eResponse<T>> {
        return parse<T>(
          await raw(path, { method: 'POST', headers: mutationHeaders(), body: JSON.stringify(withDefaults(path, body)) }),
        );
      },
      async put<T>(path: string, body?: unknown): Promise<E2eResponse<T>> {
        return parse<T>(
          await raw(path, { method: 'PUT', headers: mutationHeaders(), body: JSON.stringify(body) }),
        );
      },
      async patch<T>(path: string, body?: unknown): Promise<E2eResponse<T>> {
        return parse<T>(
          await raw(path, { method: 'PATCH', headers: mutationHeaders(), body: JSON.stringify(body) }),
        );
      },
      async delete<T>(path: string): Promise<E2eResponse<T>> {
        return parse<T>(await raw(path, { method: 'DELETE', headers: mutationHeaders() }));
      },
      raw,
    };
  }

  const superadminSession = await createSessionFor(superadminUser.id);
  const superadminClient = buildClient(superadminSession);

  return {
    prisma,
    superadmin(): E2eClient {
      return superadminClient;
    },
    async operator(permissions: string[] = []): Promise<E2eClient> {
      const user = await prisma.user.create({
        data: {
          login: `operator-${label}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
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
      const session = await createSessionFor(user.id);
      return buildClient(session);
    },
    anonymous(): E2eClient {
      return buildClient();
    },
    async clientOf(userId: string): Promise<E2eClient> {
      return buildClient(await createSessionFor(userId));
    },
    get<T>(type: Type<T> | string | symbol): T {
      return app.get<T>(type);
    },
    async restart(config: Partial<TestAppConfig> = {}): Promise<E2eApp> {
      await app.close();
      return bootE2eApp(label, { ...options, config: { ...options.config, ...config } }, database, vendor, false);
    },
    async close(): Promise<void> {
      await app.close();
      await database.drop();
    },
  };
}

async function activateLicense(baseUrl: string, label: string, vendor: VendorKeys): Promise<void> {
  const licenseKey = signLicense(
    { v: 1, id: `LIC-TEST-${label.toUpperCase()}-0001`, hwid: DEV_HWID, issued: new Date().toISOString() },
    vendor.privateKey,
  );

  const activationResponse = await fetch(`${baseUrl}/activation`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      licenseKey,
      login: `admin-${label}`,
      password: 'Passw0rd!',
      passwordConfirm: 'Passw0rd!',
    }),
  });

  if (!activationResponse.ok) {
    const body = (await activationResponse.json()) as ErrorResponse;
    throw new Error(`Активация не удалась: ${activationResponse.status} ${JSON.stringify(body)}`);
  }
}
