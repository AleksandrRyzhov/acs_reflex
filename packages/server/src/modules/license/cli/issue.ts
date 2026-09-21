#!/usr/bin/env bun
/**
 * Выпуск лицензионного ключа для заказчика.
 *
 * Заказчик сообщает отпечаток оборудования со страницы активации,
 * вы выпускаете ключ и отправляете его в ответ.
 *
 *   bun packages/server/src/modules/license/cli/issue.ts \
 *     --cpu 10000000abcd1234 \
 *     --mac dc:a6:32:11:22:33 \
 *     --sd 035344534c33324780a1b2c3d400e1f2 \
 *     --customer "ООО Пример" --note "счёт 142"
 *
 * Отпечаток можно передать одной строкой, как её показывает
 * страница активации:
 *
 *   bun .../issue.ts --hwid "10000000abcd1234|dc:a6:32:11:22:33|0353..."
 */
import { createPrivateKey } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Hwid } from '../hwid.types';
import { type LicensePayload, signLicense } from '../license.format';

const PRIVATE_PATH = resolve(process.cwd(), 'licenses/private/vendor-private.pem');

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  const hwid = resolveHwid(args);
  if (!hwid) {
    fail(
      'Укажите отпечаток оборудования: --hwid "cpu|mac|sd" либо --cpu, --mac и --sd по отдельности.',
    );
  }

  let privatePem: string;
  try {
    privatePem = await readFile(args.key ?? PRIVATE_PATH, 'utf8');
  } catch {
    fail(`Не найден приватный ключ: ${args.key ?? PRIVATE_PATH}\nСоздайте его командой keygen.ts`);
  }

  const payload: LicensePayload = {
    v: 1,
    id: args.id ?? generateLicenseId(),
    hwid,
    issued: new Date().toISOString(),
  };

  const key = signLicense(payload, createPrivateKey(privatePem));

  // Запись в реестр до вывода ключа: ключ, не попавший в реестр,
  // невозможно связать с клиентом при обращении в поддержку.
  await appendToRegistry({
    id: payload.id,
    hwid: `${hwid.cpuSerial}|${hwid.mac}|${hwid.sdCid}`,
    issued: payload.issued,
    customer: args.customer ?? null,
    note: args.note ?? null,
    replacesId: args.replaces ?? null,
  });

  process.stdout.write(`
Лицензия ${payload.id}${args.customer ? ` для «${args.customer}»` : ''}

  Процессор:  ${hwid.cpuSerial || '(недоступен)'}
  MAC:        ${hwid.mac || '(недоступен)'}
  SD-карта:   ${hwid.sdCid || '(недоступна)'}

Ключ для заказчика:

${key}

`);

  const missing = Object.values(hwid).filter((v) => v === '').length;
  if (missing > 1) {
    process.stdout.write(
      'ВНИМАНИЕ: недоступно более одного компонента отпечатка.\n' +
        'Такой ключ не подтвердится даже на «родном» оборудовании,\n' +
        'поскольку для работы требуется совпадение минимум двух из трёх.\n\n',
    );
  }
}

interface Args {
  hwid?: string;
  cpu?: string;
  mac?: string;
  sd?: string;
  /** Клиент — только для реестра, в ключ не попадает. */
  customer?: string;
  /** Произвольная пометка: номер счёта, серийник корпуса. */
  note?: string;
  /** Идентификатор заменяемой лицензии (замена оборудования). */
  replaces?: string;
  id?: string;
  key?: string;
}

interface RegistryEntry {
  id: string;
  hwid: string;
  issued: string;
  customer: string | null;
  note: string | null;
  replacesId: string | null;
}

/**
 * Дописывает строку в реестр выданных лицензий.
 *
 * JSONL, а не JSON-массив: строки только добавляются, файл не нужно
 * читать и переписывать целиком, а конфликты при слиянии в git
 * разрешаются построчно.
 */
async function appendToRegistry(entry: RegistryEntry): Promise<void> {
  const path = resolve(process.cwd(), 'licenses/registry.jsonl');
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(entry)}
`, 'utf8');
}

function parseArgs(argv: string[]): Args {
  const args: Args = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token?.startsWith('--')) continue;

    const name = token.slice(2) as keyof Args;
    const value = argv[i + 1];
    if (value !== undefined && !value.startsWith('--')) {
      args[name] = value;
      i += 1;
    }
  }

  return args;
}

function resolveHwid(args: Args): Hwid | undefined {
  if (args.hwid) {
    const [cpuSerial = '', mac = '', sdCid = ''] = args.hwid.split('|').map((p) => p.trim());
    return { cpuSerial, mac, sdCid };
  }

  if (args.cpu || args.mac || args.sd) {
    return { cpuSerial: args.cpu ?? '', mac: args.mac ?? '', sdCid: args.sd ?? '' };
  }

  return undefined;
}

/** Идентификатор вида LIC-2026-A7F3C1 для учёта выпущенных лицензий. */
function generateLicenseId(): string {
  const year = new Date().getFullYear();
  const random = Math.random().toString(16).slice(2, 8).toUpperCase();
  return `LIC-${year}-${random}`;
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

void main();
