import { randomUUID } from 'node:crypto';
import { SerialPrismaPg } from '../database/serial-prisma-pg';
import { PrismaClient } from '../../generated/prisma/client';

/**
 * Изолированная схема Postgres на один e2e-файл.
 *
 * Зачем: e2e-файлы поднимают полное приложение на одной БД, а в ней
 * ровно одна строка лицензии (`license.id = 1`) и ровно один суперадмин
 * (частичный индекс `users_single_superadmin`). Пока все файлы работают
 * в схеме `public`, они делят эти две строки: один файл чистит лицензию
 * в своём `beforeEach`, пока другой уже активирован и ждёт своего
 * администратора. Последовательный прогон это скрывает, но не чинит —
 * `bun test --parallel` роняет около тридцати тестов.
 *
 * Схема на файл убирает саму общую переменную: каждому файлу достаётся
 * собственная лицензия и собственный суперадмин, а `deleteMany` одного
 * файла физически не видит строк другого.
 */

/** DDL всех миграций, собранный один раз на процесс. */
let schemaDdl: Promise<string> | undefined;

/**
 * Снимок структуры из схемы `public`, которую держит `prisma migrate`.
 *
 * Структуру берём с уже мигрированной базы, а не повторным прогоном
 * миграций: `events` партиционирована ручным SQL и частично вне
 * контроля Prisma, а `pg_dump` в окружении разработчика есть не всегда.
 */
async function loadSchemaDdl(connectionString: string): Promise<string> {
  const admin = adminClient(connectionString);
  try {
    const rows = await admin.$queryRawUnsafe<Array<{ ddl: string | null }>>(SCHEMA_SNAPSHOT_QUERY);
    const ddl = rows[0]?.ddl;
    if (!ddl) {
      throw new Error(
        'Не удалось снять структуру схемы public. Применены ли миграции? ' +
          'cd packages/server && bunx --bun prisma migrate dev',
      );
    }
    return ddl;
  } finally {
    await admin.$disconnect();
  }
}

/**
 * Клиент к схеме public — для CREATE/DROP SCHEMA.
 *
 * Отдельный от `pg`: типы для него в проекте не установлены, а ставить
 * @types/pg ради четырёх запросов — лишняя зависимость. PrismaClient уже
 * типизирован, и $queryRawUnsafe отдаёт тот же сырой SQL.
 */
function adminClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new SerialPrismaPg({ connectionString }) });
}

export interface E2eDatabase {
  /** DATABASE_URL с search_path на приватную схему этого файла. */
  readonly databaseUrl: string;
  /** Имя схемы — его нужно передать в `new SerialPrismaPg(..., { schema })`. */
  readonly schema: string;
  /** Удаляет схему целиком. Вызывать в afterAll. */
  drop(): Promise<void>;
}

/**
 * То же для интеграционных спек, которые поднимают PrismaClient сами,
 * без Nest: клиент уже подключён к приватной схеме.
 *
 * ```ts
 * let db: IsolatedPrisma;
 * beforeAll(async () => { db = await createIsolatedPrisma('users-service'); });
 * afterAll(async () => { await db.close(); });
 * ```
 */
export interface IsolatedPrisma {
  readonly prisma: PrismaClient;
  /** Отключает клиент и удаляет схему. Вызывать в afterAll. */
  close(): Promise<void>;
}

export async function createIsolatedPrisma(label: string): Promise<IsolatedPrisma> {
  const database = await createE2eDatabase(label);
  const prisma = new PrismaClient({
    adapter: new SerialPrismaPg(
      { connectionString: database.databaseUrl },
      { schema: database.schema },
    ),
  });

  return {
    prisma,
    async close(): Promise<void> {
      await prisma.$disconnect();
      await database.drop();
    },
  };
}

/**
 * Создаёт схему со структурой проекта и возвращает URL для неё.
 *
 * @param label человекочитаемый префикс имени схемы — видно в psql,
 *   если прогон упал и схема осталась.
 */
export async function createE2eDatabase(label: string): Promise<E2eDatabase> {
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) {
    throw new Error('DATABASE_URL не задан — скопируйте .env.example в .env');
  }

  schemaDdl ??= loadSchemaDdl(baseUrl);
  const ddl = await schemaDdl;

  const schema = `e2e_${label}_${randomUUID().replaceAll('-', '')}`.slice(0, 63);

  const admin = adminClient(baseUrl);
  try {
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    // DDL снят без имён схем, поэтому объекты лягут в первую схему
    // search_path. Весь снимок идёт одним $executeRawUnsafe: он передаёт
    // текст как есть, а несколько операторов в одном запросе Postgres
    // выполняет в неявной транзакции — схема создаётся целиком или никак.
    await admin.$executeRawUnsafe(`SET search_path TO "${schema}";\n${ddl}`);
  } finally {
    await admin.$disconnect();
  }

  // Схему задают два независимых механизма, и нужны оба:
  //   options=-c search_path — его читает драйвер pg, по нему работает
  //     $queryRaw и прочий сырой SQL;
  //   { schema } в PrismaPg — его подставляет в генерируемый SQL сам
  //     Prisma Client (см. adminClient, createIsolatedPrisma и
  //     PrismaService).
  // Параметра `?schema=` в URL недостаточно: PrismaPg передаёт строку
  // подключения драйверу pg, который про него не знает, — запросы
  // Prisma молча уходили бы в public, и изоляция была бы мнимой.
  const url = new URL(baseUrl);
  url.searchParams.delete('schema');
  url.searchParams.set('options', `-c search_path=${schema}`);

  return {
    databaseUrl: url.toString(),
    schema,
    async drop(): Promise<void> {
      const dropper = adminClient(baseUrl);
      try {
        await dropper.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await dropper.$disconnect();
      }
    },
  };
}

/**
 * Собирает DDL схемы `public` средствами самого Postgres.
 *
 * Порядок важен: сначала типы и таблицы, затем данные partition-родителей,
 * затем индексы и внешние ключи — иначе ссылка встретится раньше цели.
 */
const SCHEMA_SNAPSHOT_QUERY = `
WITH sequences AS (
  -- Последовательности идут первыми: столбцы ссылаются на них
  -- в DEFAULT nextval(...), и к моменту CREATE TABLE они уже нужны.
  SELECT string_agg(format('CREATE SEQUENCE %I AS %s;', c.relname,
                           format_type(s.seqtypid, NULL)), E'\\n') AS ddl
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_sequence s ON s.seqrelid = c.oid
  WHERE n.nspname = 'public' AND c.relkind = 'S'
),
types AS (
  SELECT string_agg(
    format('CREATE TYPE %I AS ENUM (%s);', t.typname,
      (SELECT string_agg(quote_literal(e.enumlabel), ', ' ORDER BY e.enumsortorder)
         FROM pg_enum e WHERE e.enumtypid = t.oid)),
    E'\\n') AS ddl
  FROM pg_type t
  JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = 'public' AND t.typtype = 'e'
),
tables AS (
  SELECT string_agg(stmt, E'\\n' ORDER BY is_partition, tablename) AS ddl
  FROM (
    SELECT c.relname AS tablename,
      (c.relkind = 'r' AND c.relispartition) AS is_partition,
      CASE
        WHEN c.relispartition THEN
          format('CREATE TABLE %I PARTITION OF %I %s;', c.relname,
            (SELECT p.relname FROM pg_class p
               JOIN pg_inherits i ON i.inhparent = p.oid
              WHERE i.inhrelid = c.oid),
            pg_get_expr(c.relpartbound, c.oid))
        ELSE
          format('CREATE TABLE %I (%s)%s;', c.relname,
            (SELECT string_agg(
                      format('%I %s%s%s', a.attname,
                             format_type(a.atttypid, a.atttypmod),
                             CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END,
                             COALESCE(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '')),
                      ', ' ORDER BY a.attnum)
               FROM pg_attribute a
               LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
              WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped),
            COALESCE(' PARTITION BY ' || pg_get_partkeydef(c.oid), ''))
      END AS stmt
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      AND c.relname <> '_prisma_migrations'
  ) s
),
constraints AS (
  SELECT string_agg(
    format('ALTER TABLE %I ADD CONSTRAINT %I %s;', c.relname, con.conname,
           pg_get_constraintdef(con.oid)),
    E'\\n' ORDER BY CASE con.contype WHEN 'p' THEN 1 WHEN 'u' THEN 2
                                     WHEN 'c' THEN 3 ELSE 4 END) AS ddl
  FROM pg_constraint con
  JOIN pg_class c ON c.oid = con.conrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname <> '_prisma_migrations'
    AND NOT c.relispartition
    AND con.contype IN ('p', 'u', 'c', 'f')
    -- conislocal исключает constraint'ы, унаследованные от партиционированного
    -- родителя (events): FK на такой родитель Postgres клонирует на каждую
    -- партицию под собственным именем (…_fkey_1, _fkey_2, …) — их создавать
    -- в снимке не нужно, они появятся сами при "PARTITION OF" ниже.
    AND con.conislocal
),
indexes AS (
  -- indexdef приходит без завершающей точки с запятой, в отличие от
  -- остальных веток: без неё следующий CREATE склеится с предыдущим.
  SELECT string_agg(replace(indexdef, 'public.', '') || ';', E'\\n') AS ddl
  FROM pg_indexes i
  WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
    AND NOT EXISTS (
      SELECT 1 FROM pg_constraint con
       WHERE con.conname = i.indexname AND con.contype IN ('p', 'u'))
)
SELECT concat_ws(E'\\n',
  NULLIF(sequences.ddl, ''), NULLIF(types.ddl, ''), NULLIF(tables.ddl, ''),
  NULLIF(constraints.ddl, ''), NULLIF(indexes.ddl, '')) AS ddl
FROM sequences, types, tables, constraints, indexes;
`;
