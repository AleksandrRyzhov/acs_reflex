import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackupStatusService } from './backup-status.service';

/** Файл состояния бэкапа пишет shell-скрипт (шаг 83): сервер не верит ему на слово. */
describe('BackupStatusService', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'backup-status-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const service = (file: string | null) => new BackupStatusService({ backupStatusFile: file } as never);

  it('файл не задан — бэкап здесь не ведётся', async () => {
    expect(await service(null).read()).toEqual({ configured: false });
  });

  it('файла нет — копий ещё не было', async () => {
    expect(await service(join(dir, 'absent.json')).read()).toEqual({ configured: true, status: null });
  });

  it('повреждённый файл — как «копий нет», без исключения', async () => {
    const file = join(dir, 'broken.json');
    await writeFile(file, '{"ok": "yes"');
    expect(await service(file).read()).toEqual({ configured: true, status: null });
    await writeFile(file, JSON.stringify({ ok: true, lastSuccessAt: 'вчера' }));
    expect(await service(file).read()).toEqual({ configured: true, status: null });
  });

  it('файл скрипта — как есть', async () => {
    const file = join(dir, 'status.json');
    const status = {
      lastAttemptAt: '2026-10-11T03:31:12Z',
      lastSuccessAt: '2026-10-11T03:31:40Z',
      ok: true,
      file: 'reflex-reflex-a1b2c3-20261011-033112',
      sizeBytes: 123_456_789,
      error: null,
    };
    await writeFile(file, JSON.stringify(status));
    expect(await service(file).read()).toEqual({ configured: true, status });
  });
});
