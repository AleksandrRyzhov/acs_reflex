import { afterEach, expect, it } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { rm } from 'node:fs/promises';
import { acceptTask } from './accept';
import {
  collectDiff,
  defaultFlakyPath,
  diffStat,
  formatSummary,
  gitRev,
  reviewDiff,
  riskyFiles,
  runGate,
  runGit,
  workTreeHash,
  type FileDiff,
} from './gate';
import { openStore, type DevTgStore } from './store';

const dirs: string[] = [];
const stores: DevTgStore[] = [];

afterEach(async () => {
  for (const store of stores) store.close();
  stores.length = 0;
  for (const dir of dirs) {
    try {
      await rm(dir, { recursive: true, force: true });
    } catch {
      await Bun.sleep(200);
      await rm(dir, { recursive: true, force: true });
    }
  }
  dirs.length = 0;
});

function diff(input: Partial<FileDiff> & Pick<FileDiff, 'path'>): FileDiff {
  return { status: input.status ?? 'M', added: input.added ?? [], removed: input.removed ?? [], path: input.path };
}

function codes(files: FileDiff[], allowDeps = false): string[] {
  return reviewDiff(files, allowDeps).map((item) => item.code);
}

async function scratch(): Promise<string> {
  const dir = await mkdtempSafe();
  return dir;
}

async function mkdtempSafe(): Promise<string> {
  const { mkdtemp } = await import('node:fs/promises');
  const dir = await mkdtemp(join(tmpdir(), 'dev-tg-gate-'));
  dirs.push(dir);
  return dir;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await runGit(cwd, args);
  if (result.code !== 0) throw new Error(`${args.join(' ')} → ${result.code} ${result.err}`);
  return result.out.trim();
}

async function initGit(dir: string): Promise<void> {
  await git(dir, ['init', '-b', 'main']);
  await git(dir, ['config', 'user.email', 'dev@example.com']);
  await git(dir, ['config', 'user.name', 'Dev']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
}

it('зависимости: нарушение найдено', () => {
  expect(codes([diff({ path: 'package.json', added: ['  "name": "x"'] })])).toContain('deps');
  expect(codes([diff({ path: 'packages/server/package.json', added: ['  "name": "x"'] })])).toContain('deps');
});

it('зависимости: чисто', () => {
  expect(codes([diff({ path: 'packages/server/src/a.ts', added: ['export const a = 1;'] })])).not.toContain('deps');
  expect(codes([diff({ path: 'package.json', added: ['  "name": "x"'] })], true)).not.toContain('deps');
});

it('Json: нарушение найдено', async () => {
  expect(
    codes([diff({ path: 'packages/server/prisma/schema.prisma', added: ['  payload Json?'] })]),
  ).toContain('json');
  const dir = await scratch();
  const schema = join(dir, 'packages', 'server', 'prisma', 'schema.prisma');
  mkdirSync(dirname(schema), { recursive: true });
  writeFileSync(schema, 'model A {\n  id Int\n}\n');
  await initGit(dir);
  await git(dir, ['add', '.']);
  await git(dir, ['commit', '-m', 'init']);
  writeFileSync(schema, 'model A {\n  id Int\n  payload Json?\n}\n');
  writeFileSync(join(dir, 'notes.txt'), 'x\n');
  const files = await collectDiff(dir, 'HEAD');
  const found = codes(files);
  expect(found).toContain('json');
  expect(found).toContain('foreign');
  expect(riskyFiles(files)).toContain('packages/server/prisma/schema.prisma');
});

it('Json: чисто', () => {
  expect(
    codes([
      diff({
        path: 'packages/server/prisma/schema.prisma',
        added: ['// ЗАПРЕТ: никаких полей типа Json/Json?', '  name String'],
      }),
    ]),
  ).not.toContain('json');
});

it('массив скаляров: нарушение найдено', () => {
  expect(
    codes([diff({ path: 'packages/server/prisma/schema.prisma', added: ['  tags String[]'] })]),
  ).toContain('scalar');
});

it('массив скаляров: чисто', () => {
  expect(codes([diff({ path: 'packages/server/prisma/schema.prisma', added: ['  name String'] })])).not.toContain(
    'scalar',
  );
});

it('.skip: нарушение найдено', () => {
  expect(codes([diff({ path: 'packages/server/src/foo.spec.ts', added: ['  it.skip("x", () => {});'] })])).toContain(
    'skip',
  );
});

it('.skip: чисто', () => {
  const files = [
    diff({
      path: 'packages/server/src/foo.spec.ts',
      added: ['  // не используй it.skip', "  expect(text).not.toContain('it.skip');"],
    }),
    diff({ path: 'scripts/dev-tg/gate.spec.ts', added: ['  it.skip("образец", () => {});'] }),
  ];
  expect(codes(files)).not.toContain('skip');
});

it('порог покрытия: нарушение найдено', () => {
  expect(
    codes([
      diff({
        path: 'scripts/test.ts',
        added: ['  server: { lines: 90, functions: 97 },'],
        removed: ['  server: { lines: 98, functions: 97 },'],
      }),
    ]),
  ).toContain('coverage');
});

it('порог покрытия: чисто', () => {
  expect(
    codes([
      diff({
        path: 'scripts/test.ts',
        added: ['// комментарий к порогу'],
        removed: ['// старый комментарий'],
      }),
    ]),
  ).not.toContain('coverage');
});

it('$transaction с audit.write: нарушение найдено', () => {
  expect(
    codes([
      diff({
        path: 'packages/server/src/modules/users/users.service.ts',
        added: ['    await prisma.$transaction(async (tx) => {', '      await audit.write(tx, {});', '    });'],
      }),
    ]),
  ).toContain('transaction');
});

it('$transaction с audit.write: чисто', () => {
  const files = [
    diff({
      path: 'packages/server/src/modules/users/users.service.ts',
      added: ['    return this.withDomainEvents(async (tx) => {', '      await this.audit.write(tx, {});', '    });'],
    }),
    diff({
      path: 'scripts/dev-tg/gate.ts',
      added: ['await prisma.$transaction(async (tx) => {', '  await audit.write(tx, {});'],
    }),
    diff({
      path: 'packages/server/src/modules/audit/audit.writer.spec.ts',
      added: ['    await prisma.$transaction(async (tx) => {', '      await audit.write(tx, {});'],
    }),
  ];
  expect(codes(files)).not.toContain('transaction');
});

it('кириллица: нарушение найдено', () => {
  expect(
    codes([diff({ path: 'packages/client/src/pages/home.tsx', added: ['  return <h1>Привет</h1>;'] })]),
  ).toContain('cyrillic');
});

it('кириллица: чисто', () => {
  const files = [
    diff({
      path: 'packages/client/src/pages/home.tsx',
      added: ['  // Привет', '  /* Привет */', '  {/* Привет */}', '   * Привет'],
    }),
    diff({ path: 'packages/server/src/modules/reports/report.spec.ts', added: ['  const title = "Отчёт";'] }),
    diff({ path: 'scripts/dev-tg/menu.ts', added: ['export const label = "Привет";'] }),
    diff({ path: 'docs/DEV_GUIDE.md', added: ['кириллица'] }),
  ];
  expect(codes(files)).not.toContain('cyrillic');
});

it('правка принятой миграции: нарушение найдено', () => {
  expect(
    codes([
      diff({
        path: 'packages/server/prisma/migrations/20261104053000_intercom_device_phonebook/migration.sql',
        status: 'M',
        added: ['ALTER TABLE x ADD COLUMN y TEXT;'],
      }),
    ]),
  ).toContain('migration');
});

it('правка принятой миграции: чисто', () => {
  expect(
    codes([
      diff({
        path: 'packages/server/prisma/migrations/20261105000000_new_step/migration.sql',
        status: 'A',
        added: ['CREATE TABLE y (id INTEGER);'],
      }),
    ]),
  ).not.toContain('migration');
});

it('посторонний файл: нарушение найдено', () => {
  expect(codes([diff({ path: 'notes.txt', status: 'A', added: ['заметка'] })])).toContain('foreign');
  const lines = formatSummary({
    ok: false,
    failures: Array.from({ length: 40 }, (_, index) => `пункт ${index}`),
    coverage: null,
    stat: diffStat([]),
    risky: [],
  }).split('\n');
  expect(lines.length).toBeLessThanOrEqual(30);
  expect(lines.at(-1)).toContain('ещё');
});

it('посторонний файл: чисто', () => {
  expect(
    codes([
      diff({ path: 'packages/server/src/modules/health/health.service.ts', added: ['export const ok = true;'] }),
      diff({ path: 'scripts/dev-tg/gate.ts', added: ['export const gate = true;'] }),
      diff({ path: 'docs/DEV_GUIDE.md', added: ['мост'] }),
    ]),
  ).not.toContain('foreign');
});

it('плавающий тест перезапущен один раз и прошёл', async () => {
  const dir = await scratch();
  const flaky = join(dir, 'flaky.txt');
  writeFileSync(
    flaky,
    'packages/server/src/modules/sse/sse.controller.e2e.spec.ts\tсмена прав — без разрыва\tГонка кадра SSE\n',
  );
  const output = [
    'packages\\server\\src\\modules\\sse\\sse.controller.e2e.spec.ts:',
    '(fail) смена прав — без разрыва: личный кадр, затем поток фильтруется по новым правам [2.00ms]',
    '(fail) смена прав — без разрыва: личный кадр, затем поток фильтруется по новым правам [2.00ms]',
  ].join('\n');
  const retried: string[][] = [];
  const result = await runGate({
    dir,
    allowDeps: false,
    flakyPath: flaky,
    diff: [],
    treeHash: 'abc',
    commands: {
      typecheck: async () => ({ code: 0, output: '' }),
      test: async () => ({ code: 1, output }),
      retest: async (file, name) => {
        retried.push([file, name]);
        return { code: 0, output: '1 pass\n' };
      },
    },
  });
  expect(result.ok).toBe(true);
  expect(retried).toEqual([
    [
      'packages/server/src/modules/sse/sse.controller.e2e.spec.ts',
      'смена прав — без разрыва: личный кадр, затем поток фильтруется по новым правам',
    ],
  ]);
  const listed = readFileSync(defaultFlakyPath(), 'utf8')
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      return trimmed !== '' && !trimmed.startsWith('#');
    })
    .join('\n');
  expect(listed).toContain('смена прав — без разрыва');
  expect(listed).toContain('Гонка кадра SSE');
  expect(listed).not.toContain('generateLicenseId');
});

it('неизвестный упавший тест не перезапускается', async () => {
  const dir = await scratch();
  const output = [
    'packages\\server\\src\\modules\\license\\cli\\vendor-server.spec.ts:',
    '(fail) другой тест [1.00ms]',
  ].join('\n');
  const result = await runGate({
    dir,
    allowDeps: false,
    flakyPath: defaultFlakyPath(),
    diff: [],
    treeHash: 'abc',
    commands: {
      typecheck: async () => ({ code: 0, output: '' }),
      test: async () => ({ code: 1, output }),
      retest: async () => {
        throw new Error('retest');
      },
    },
  });
  expect(result.ok).toBe(false);
  expect(result.summary).toContain('другой тест');
  expect(result.exitCode).toBe(1);
});

async function pair(): Promise<{ main: string; clone: string; store: DevTgStore }> {
  const dir = await scratch();
  const main = join(dir, 'main');
  const clone = join(dir, 'clone');
  mkdirSync(main, { recursive: true });
  await initGit(main);
  writeFileSync(join(main, 'file.txt'), 'a\n');
  await git(main, ['add', '.']);
  await git(main, ['commit', '-m', 'init']);
  await git(dir, ['clone', main, clone]);
  await git(clone, ['config', 'user.email', 'dev@example.com']);
  await git(clone, ['config', 'user.name', 'Dev']);
  await git(clone, ['config', 'core.autocrlf', 'false']);
  const store = openStore(join(dir, 'state.db'));
  stores.push(store);
  return { main, clone, store };
}

async function checked(store: DevTgStore, clone: string, hash: string): Promise<number> {
  const id = store.insertQueuedTask({ kind: 'grok', title: 'приёмка', body: 'job', sessionKey: null, workspace: clone });
  expect(store.beginRun(id)).toBe(true);
  expect(store.passGate(id, hash)).toBe(true);
  return id;
}

it('принятие: fast-forward', async () => {
  const { main, clone, store } = await pair();
  const before = await git(main, ['rev-parse', 'HEAD']);
  writeFileSync(join(clone, 'file.txt'), 'b\n');
  writeFileSync(join(main, 'other.txt'), 'keep\n');
  const hash = await workTreeHash(clone);
  expect(hash).not.toBeNull();
  const id = await checked(store, clone, hash!);
  const message = join(main, '..', 'message.txt');
  writeFileSync(message, 'принятие\n');
  const result = await acceptTask({ store, taskId: id, messageFile: message, mainDir: main });
  expect(result.ok).toBe(true);
  expect(readFileSync(join(main, 'file.txt'), 'utf8')).toBe('b\n');
  expect(readFileSync(join(main, 'other.txt'), 'utf8')).toBe('keep\n');
  expect(readFileSync(join(clone, 'file.txt'), 'utf8')).toBe('b\n');
  const head = await git(main, ['rev-parse', 'HEAD']);
  expect(head).toBe(await git(clone, ['rev-parse', 'HEAD']));
  expect(head).not.toBe(before);
  expect(await git(main, ['rev-parse', 'HEAD^'])).toBe(before);
  expect((await git(main, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(' ')).toHaveLength(2);
});

it('дерево изменилось после проверки — принятие отказано', async () => {
  const { main, clone, store } = await pair();
  const before = await gitRev(main);
  writeFileSync(join(clone, 'file.txt'), 'b\n');
  const hash = await workTreeHash(clone);
  const id = await checked(store, clone, hash!);
  writeFileSync(join(clone, 'file.txt'), 'c\n');
  const message = join(dirname(main), 'message.txt');
  writeFileSync(message, 'нет\n');
  const result = await acceptTask({ store, taskId: id, messageFile: message, mainDir: main });
  expect(result.ok).toBe(false);
  expect(result.message).toContain('Дерево изменилось после проверки');
  expect(await gitRev(main)).toBe(before);
  expect(await gitRev(clone)).toBe(before);
});

it('принятие без проверки — отказ', async () => {
  const { main, clone, store } = await pair();
  const before = await gitRev(main);
  writeFileSync(join(clone, 'file.txt'), 'b\n');
  const id = store.insertQueuedTask({ kind: 'grok', title: 'без', body: 'job', sessionKey: null, workspace: clone });
  const message = join(dirname(main), 'message.txt');
  writeFileSync(message, 'нет\n');
  const result = await acceptTask({ store, taskId: id, messageFile: message, mainDir: main });
  expect(result.ok).toBe(false);
  expect(result.message).toContain('Принятие без проверки');
  expect(await gitRev(main)).toBe(before);
  expect(await gitRev(clone)).toBe(before);
});

it('принятие: пересечение с основным каталогом — отказ', async () => {
  const { main, clone, store } = await pair();
  const before = await gitRev(main);
  writeFileSync(join(clone, 'file.txt'), 'b\n');
  writeFileSync(join(main, 'file.txt'), 'local\n');
  const hash = await workTreeHash(clone);
  const id = await checked(store, clone, hash!);
  const message = join(dirname(main), 'message.txt');
  writeFileSync(message, 'нет\n');
  const result = await acceptTask({ store, taskId: id, messageFile: message, mainDir: main });
  expect(result.ok).toBe(false);
  expect(result.message).toContain('незакоммиченные изменения тех же файлов');
  expect(await gitRev(main)).toBe(before);
  expect(await gitRev(clone)).toBe(before);
  expect(readFileSync(join(main, 'file.txt'), 'utf8')).toBe('local\n');
});
