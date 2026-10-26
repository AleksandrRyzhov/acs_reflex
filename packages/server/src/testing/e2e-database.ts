import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SerialPrismaPg } from '../database/serial-prisma-pg';
import { PrismaClient } from '../../generated/prisma/client';

/**
 * Своя база Postgres на один тестовый файл — копия шаблона с миграциями (ADR-0037).
 *
 * Зачем своя: e2e-файлы поднимают полное приложение, а в нём ровно одна
 * строка лицензии (`license.id = 1`) и ровно один суперадмин (частичный
 * индекс `users_single_superadmin`). Общая база дала бы гонки: один файл
 * чистит лицензию в своём `beforeEach`, пока другой уже активирован и ждёт
 * своего администратора. База на файл убирает саму общую переменную.
 *
 * Зачем копия шаблона: `CREATE DATABASE … TEMPLATE` — ~0,1 с, а снимок DDL
 * (до шага 201) — 2–7 с на файл; и копия совпадает с тем, что даёт
 * `prisma migrate deploy`, со всем, что в миграциях есть, — без самописного
 * снимка, который мог что-то не перенести.
 */

/** packages/server — каталог prisma.config.ts; отсюда запускается prisma. */
const SERVER_DIR = fileURLToPath(new URL('../../', import.meta.url));
const MIGRATIONS_DIR = join(SERVER_DIR, 'prisma', 'migrations');

const TEMPLATE_PREFIX = 'reflex_tpl_';
/** Базы файлов и недостроенные шаблоны: `reflex_t_<секунды>_…` — по времени их находит уборка. */
const TEMPORARY_PREFIX = 'reflex_t_';
/** Прогон не дошёл до `afterAll` (прервали, упал процесс) — база файла дольше не живёт. */
const STALE_TEMPORARY_MS = 6 * 3_600_000;
/** Шаблон с чужим отпечатком миграций — другая ветка или рабочая копия; не трогать, пока он может быть нужен. */
const STALE_TEMPLATE_MS = 7 * 24 * 3_600_000;
const MAX_CLONE_RETRIES = 10;

export interface TestDatabaseOptions {
  /**
   * Сервер с записью на диск и настройками Postgres устройства
   * (`TEST_LOAD_DATABASE_URL`) — для замеров скорости. Иначе — база в памяти.
   */
  readonly durable?: boolean;
}

export interface E2eDatabase {
  /** DATABASE_URL базы этого файла; схема — `public`. */
  readonly databaseUrl: string;
  /** Удаляет базу целиком, даже с открытыми соединениями. Вызывать в afterAll. */
  drop(): Promise<void>;
}

/**
 * То же для интеграционных спек, которые поднимают PrismaClient сами,
 * без Nest: клиент уже подключён к базе файла.
 *
 * ```ts
 * let db: IsolatedPrisma;
 * beforeAll(async () => { db = await createIsolatedPrisma('users-service'); });
 * afterAll(async () => { await db.close(); });
 * ```
 */
export interface IsolatedPrisma {
  readonly prisma: PrismaClient;
  /** Отключает клиент и удаляет базу. Вызывать в afterAll. */
  close(): Promise<void>;
}

export async function createIsolatedPrisma(label: string, options: TestDatabaseOptions = {}): Promise<IsolatedPrisma> {
  const database = await createE2eDatabase(label, options);
  const prisma = new PrismaClient({ adapter: new SerialPrismaPg({ connectionString: database.databaseUrl }) });

  return {
    prisma,
    async close(): Promise<void> {
      await prisma.$disconnect();
      await database.drop();
    },
  };
}

/**
 * Создаёт базу файла копией шаблона и возвращает её адрес.
 *
 * @param label человекочитаемая часть имени базы — видно в psql, если прогон
 *   упал и база осталась (её уберёт уборка через 6 часов).
 */
export async function createE2eDatabase(label: string, options: TestDatabaseOptions = {}): Promise<E2eDatabase> {
  const server = testServerUrl(options);
  const name = temporaryDatabaseName(label);
  await cloneTemplate(server, options.durable ? 'TEST_LOAD_DATABASE_TEMPLATE' : 'TEST_DATABASE_TEMPLATE', name);

  return {
    databaseUrl: databaseUrl(server, name),
    async drop(): Promise<void> {
      await withAdmin(server, (admin) => admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    },
  };
}

/**
 * Найденный или построенный шаблон — по адресу сервера. Живёт один файл: Bun
 * гоняет каждый файл в чистом окружении (даже `process` свой), поэтому
 * `scripts/test.ts` готовит шаблон заранее и передаёт имя в
 * `TEST_DATABASE_TEMPLATE` / `TEST_LOAD_DATABASE_TEMPLATE`.
 */
const templates = new Map<string, Promise<{ name: string; built: boolean }>>();

/**
 * Шаблон с текущими миграциями на сервере `serverUrl`: есть — имя, нет —
 * строит настоящим `prisma migrate deploy` (часть миграций — с BEGIN/COMMIT,
 * свой исполнитель SQL их бы не повторил). `sweep` — заодно уборка брошенного.
 *
 * Зовут `scripts/test.ts` (один раз до потоков) и preload прямого `bun test`.
 */
export function prepareTestTemplate(
  serverUrl: string,
  options: { sweep?: boolean } = {},
): Promise<{ name: string; built: boolean }> {
  let pending = templates.get(serverUrl);
  if (!pending) {
    pending = resolveTemplate(serverUrl, options.sweep ?? false);
    templates.set(serverUrl, pending);
    // Неудача не кэшируется: следующий вызов попробует снова.
    pending.catch(() => templates.delete(serverUrl));
  }
  return pending;
}

async function resolveTemplate(serverUrl: string, sweep: boolean): Promise<{ name: string; built: boolean }> {
  const name = `${TEMPLATE_PREFIX}${await migrationsFingerprint()}`;
  if (sweep) await sweepStaleTestDatabases(serverUrl, new Date(), name);
  const exists = await withAdmin(serverUrl, async (admin) => {
    const rows = await admin.$queryRaw<Array<{ found: number }>>`SELECT 1 AS found FROM pg_database WHERE datname = ${name}`;
    return rows.length > 0;
  });
  if (exists) return { name, built: false };
  return { name, built: await buildTemplate(serverUrl, name) };
}

/** Сервер отвечает — для понятного сообщения вместо сотни упавших файлов. */
export async function testServerReachable(serverUrl: string): Promise<boolean> {
  try {
    await withAdmin(serverUrl, (admin) => admin.$queryRaw`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Строит шаблон во временной базе и переименовывает её. Два потока, начавшие
 * одновременно, не мешают друг другу: проигравший получает «имя занято» и
 * удаляет свою копию. Возвращает false, если первым успел другой.
 */
async function buildTemplate(serverUrl: string, name: string): Promise<boolean> {
  const build = temporaryDatabaseName('template_build');
  await withAdmin(serverUrl, (admin) => admin.$executeRawUnsafe(`CREATE DATABASE "${build}"`));
  try {
    await migrateDeploy(databaseUrl(serverUrl, build));
    await withAdmin(serverUrl, async (admin) => {
      // Подключение к шаблону мешает копированию («source database is being
      // accessed by other users») — запрещаем их совсем.
      await admin.$executeRawUnsafe(`ALTER DATABASE "${build}" WITH ALLOW_CONNECTIONS false`);
      await admin.$executeRawUnsafe(`COMMENT ON DATABASE "${build}" IS 'reflex test template; created=${Date.now()}'`);
      await admin.$executeRawUnsafe(`ALTER DATABASE "${build}" RENAME TO "${name}"`);
    });
    return true;
  } catch (error) {
    await withAdmin(serverUrl, (admin) => admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${build}" WITH (FORCE)`));
    if (postgresCode(error) === '42P04') return false;
    throw error;
  }
}

async function migrateDeploy(url: string): Promise<void> {
  // prisma.config.ts загружает .env, но заданный DATABASE_URL не перетирает.
  const child = Bun.spawn([process.execPath, 'x', '--bun', 'prisma', 'migrate', 'deploy'], {
    cwd: SERVER_DIR,
    env: { ...process.env, DATABASE_URL: url },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(`prisma migrate deploy for the test template failed (exit ${exitCode}):\n${stdout}\n${stderr}`);
  }
}

async function cloneTemplate(serverUrl: string, templateVariable: string, name: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    const template = process.env[templateVariable] ?? (await prepareTestTemplate(serverUrl)).name;
    try {
      await withAdmin(serverUrl, (admin) => admin.$executeRawUnsafe(`CREATE DATABASE "${name}" TEMPLATE "${template}"`));
      return;
    } catch (error) {
      const code = postgresCode(error);
      // Шаблона нет: сервер пересоздали (база в памяти после перезапуска Docker).
      if (code === '3D000' && attempt === 0) {
        delete process.env[templateVariable];
        templates.delete(serverUrl);
        continue;
      }
      // К шаблону кто-то подключён: подключения запрещены, но суперпользователь в psql может.
      if (code === '55006' && attempt < MAX_CLONE_RETRIES) {
        await Bun.sleep(100 * (attempt + 1));
        continue;
      }
      throw error;
    }
  }
}

/**
 * Удаляет брошенное прерванными прогонами: базы файлов и недостроенные
 * шаблоны старше 6 часов, шаблоны с чужим отпечатком старше 7 дней. Свежие
 * не трогает: на одном сервере могут идти прогоны нескольких рабочих копий.
 * Возвращает имена удалённых баз.
 */
export async function sweepStaleTestDatabases(serverUrl: string, now = new Date(), keepTemplate?: string): Promise<string[]> {
  return withAdmin(serverUrl, async (admin) => {
    const rows = await admin.$queryRaw<Array<{ name: string; comment: string | null }>>`
      SELECT datname AS name, shobj_description(oid, 'pg_database') AS comment
      FROM pg_database
      WHERE starts_with(datname, ${TEMPORARY_PREFIX}) OR starts_with(datname, ${TEMPLATE_PREFIX})
    `;
    const stale = rows
      .filter(({ name, comment }) => {
        if (name.startsWith(TEMPORARY_PREFIX)) {
          const createdSeconds = Number(name.slice(TEMPORARY_PREFIX.length).split('_')[0]);
          return Number.isFinite(createdSeconds) && now.getTime() - createdSeconds * 1000 > STALE_TEMPORARY_MS;
        }
        if (name === keepTemplate) return false;
        const createdMs = Number(comment?.match(/created=(\d+)/)?.[1]);
        return Number.isFinite(createdMs) && now.getTime() - createdMs > STALE_TEMPLATE_MS;
      })
      .map(({ name }) => name);
    for (const name of stale) {
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }
    return stale;
  });
}

/**
 * Отпечаток миграций — часть имени шаблона: новая или изменённая миграция даёт
 * новый шаблон без команды разработчика. Имена каталогов и содержимое
 * `migration.sql`, с переводами строк `\n` (checkout на Windows — `\r\n`).
 */
export async function migrationsFingerprint(dir = MIGRATIONS_DIR): Promise<string> {
  const entries = await readdir(dir, { withFileTypes: true });
  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const hash = createHash('sha256');
  for (const name of names) {
    const sql = await readFile(join(dir, name, 'migration.sql'), 'utf8');
    hash.update(name).update('\0').update(sql.replaceAll('\r\n', '\n')).update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

/** Адрес тестового сервера; задаёт preload `testing/test-env.ts` (или окружение). */
function testServerUrl(options: TestDatabaseOptions): string {
  const variable = options.durable ? 'TEST_LOAD_DATABASE_URL' : 'TEST_DATABASE_URL';
  const url = process.env[variable];
  if (!url) {
    throw new Error(`${variable} is not set — run tests through bun test (preload testing/test-env.ts sets it)`);
  }
  return url;
}

/** `reflex_t_<секунды>_<метка>_<случайное>`: время в имени — для уборки, метка — для человека в psql. */
function temporaryDatabaseName(label: string): string {
  const seconds = Math.floor(Date.now() / 1000);
  const safeLabel = label.toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 32);
  return `${TEMPORARY_PREFIX}${seconds}_${safeLabel}_${randomUUID().replaceAll('-', '').slice(0, 8)}`;
}

function databaseUrl(serverUrl: string, database: string): string {
  const url = new URL(serverUrl);
  url.pathname = `/${database}`;
  // Схема — public базы файла; адрес сервера мог прийти со своими.
  url.searchParams.delete('schema');
  url.searchParams.delete('options');
  return url.toString();
}

/**
 * Клиент к служебной базе сервера — для CREATE/DROP DATABASE.
 *
 * PrismaClient, а не `pg`: типов для него в проекте нет, а ставить @types/pg
 * ради нескольких запросов — лишняя зависимость. Свой клиент на вызов:
 * открытый пул держал бы процесс теста после последнего файла.
 */
async function withAdmin<T>(serverUrl: string, run: (admin: PrismaClient) => Promise<T>): Promise<T> {
  const admin = new PrismaClient({ adapter: new SerialPrismaPg({ connectionString: serverUrl }) });
  try {
    return await run(admin);
  } finally {
    await admin.$disconnect();
  }
}

/** SQLSTATE ошибки Postgres из ответа Prisma с драйвер-адаптером. */
function postgresCode(error: unknown): string | undefined {
  const meta = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } } }).meta;
  const code = meta?.driverAdapterError?.cause?.originalCode;
  return typeof code === 'string' ? code : undefined;
}
