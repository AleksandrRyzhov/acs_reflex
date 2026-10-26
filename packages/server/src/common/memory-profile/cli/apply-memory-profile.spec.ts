import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyMemoryProfile } from './apply-memory-profile';

const MIB = 1024 * 1024;

describe('apply-memory-profile', () => {
  let dir: string;
  let calls: string[][];
  const systemctl = (args: string[]) => void calls.push(args);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'memory-profile-'));
    calls = [];
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('пишет настройки базы, переменные сервера и пределы юнита', () => {
    const postgresConf = join(dir, 'etc', 'postgres-memory', 'memory.conf');
    const serverEnv = join(dir, 'run', 'memory.env');

    const result = applyMemoryProfile(
      { totalBytes: 984 * MIB, postgresConf, serverEnv, systemdUnit: 'reflex-server.service' },
      systemctl,
    );

    expect(result).toEqual({ profile: 'small', postgresChanged: true });
    expect(readFileSync(postgresConf, 'utf8')).toContain('shared_buffers = 64MB');
    expect(readFileSync(serverEnv, 'utf8')).toContain('REFLEX_BUN_FLAGS=--smol');
    expect(calls).toEqual([
      ['set-property', '--runtime', 'reflex-server.service', 'MemoryHigh=448M', 'MemoryMax=576M'],
    ]);
  });

  it('тот же профиль — файл не переписывается (SD), смена платы — переписывается', () => {
    const postgresConf = join(dir, 'postgres-memory.conf');

    applyMemoryProfile({ totalBytes: 3780 * MIB, postgresConf }, systemctl);
    const written = statSync(postgresConf).mtimeMs;
    expect(applyMemoryProfile({ totalBytes: 3700 * MIB, postgresConf }, systemctl).postgresChanged).toBe(false);
    expect(statSync(postgresConf).mtimeMs).toBe(written);

    const moved = applyMemoryProfile({ totalBytes: 984 * MIB, postgresConf }, systemctl);
    expect(moved).toEqual({ profile: 'small', postgresChanged: true });
    expect(calls).toEqual([]);
  });
});
