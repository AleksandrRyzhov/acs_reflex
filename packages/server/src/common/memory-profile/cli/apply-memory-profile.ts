#!/usr/bin/env bun
/**
 * Применяет профиль памяти устройства (ADR-0039). Запускается от root: перед
 * стартом сервера (`deploy/systemd/reflex-prestart.sh`) и скриптами устройства
 * перед `docker compose` (`deploy/lib/common.sh`, `apply_memory_profile`):
 *
 *   bun packages/server/src/common/memory-profile/cli/apply-memory-profile.ts \
 *     --postgres-conf /etc/reflex/postgres-memory/memory.conf \
 *     [--server-env /run/reflex/memory.env] [--systemd-unit reflex-server.service] [--total-mb 1024]
 *
 * `--total-mb` — подмена объёма памяти для проверки вне устройства. Печатает
 * одну строку: профиль и объём (журнал юнита).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { MEMORY_PROFILES, pickMemoryProfile, renderPostgresConf, renderServerEnv } from '../memory-profile';

export type ApplyMemoryProfileOptions = {
  readonly totalBytes: number;
  readonly postgresConf?: string;
  readonly serverEnv?: string;
  readonly systemdUnit?: string;
};

export type ApplyMemoryProfileResult = {
  readonly profile: string;
  /** Файл настроек базы изменился: работающему Postgres нужен перезапуск (shared_buffers). */
  readonly postgresChanged: boolean;
};

/** `systemctl` с аргументами; подменяется в тестах. */
export type SystemctlRunner = (args: string[]) => void;

export function applyMemoryProfile(
  options: ApplyMemoryProfileOptions,
  systemctl: SystemctlRunner = runSystemctl,
): ApplyMemoryProfileResult {
  const profile = MEMORY_PROFILES[pickMemoryProfile(options.totalBytes)];
  const postgresChanged = options.postgresConf
    ? writeIfChanged(options.postgresConf, renderPostgresConf(profile))
    : false;
  if (options.serverEnv) writeIfChanged(options.serverEnv, renderServerEnv(profile));
  if (options.systemdUnit) {
    // --runtime: до перезагрузки, а при каждом запуске профиль выбирается заново.
    // Действует и на уже созданную cgroup юнита — сервер в ExecStartPre ещё не запущен.
    systemctl([
      'set-property',
      '--runtime',
      options.systemdUnit,
      `MemoryHigh=${profile.systemd.memoryHigh}`,
      `MemoryMax=${profile.systemd.memoryMax}`,
    ]);
  }
  return { profile: profile.name, postgresChanged };
}

/**
 * Пишет файл, только если содержимое другое (SD изнашивается от записи), и
 * атомарно — через временный файл и rename: Postgres не прочтёт половину файла.
 */
function writeIfChanged(path: string, content: string): boolean {
  let current: string | null = null;
  try {
    current = readFileSync(path, 'utf8');
  } catch {
    current = null;
  }
  if (current === content) return false;
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, content, { mode: 0o644 });
  renameSync(temporary, path);
  return true;
}

function runSystemctl(args: string[]): void {
  const result = Bun.spawnSync(['systemctl', ...args], { stdout: 'inherit', stderr: 'inherit' });
  if (result.exitCode !== 0) throw new Error(`systemctl ${args[0]} exited with ${result.exitCode}`);
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      'postgres-conf': { type: 'string' },
      'server-env': { type: 'string' },
      'systemd-unit': { type: 'string' },
      'total-mb': { type: 'string' },
    },
  });
  const totalMb = values['total-mb'] === undefined ? null : Number(values['total-mb']);
  if (totalMb !== null && !(totalMb > 0)) throw new Error('--total-mb must be a positive number');
  const totalBytes = totalMb === null ? totalmem() : totalMb * 1024 * 1024;
  const result = applyMemoryProfile({
    totalBytes,
    postgresConf: values['postgres-conf'],
    serverEnv: values['server-env'],
    systemdUnit: values['systemd-unit'],
  });
  console.log(
    `Профиль памяти: ${result.profile} (${Math.round(totalBytes / 1024 / 1024)} МиБ)` +
      (result.postgresChanged ? ', настройки базы обновлены' : ''),
  );
}
