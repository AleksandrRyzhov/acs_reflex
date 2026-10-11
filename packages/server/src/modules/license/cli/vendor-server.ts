#!/usr/bin/env bun
/**
 * Сервер выпуска лицензий.
 *
 * Запускается НА МАШИНЕ ВЕНДОРА во время сборки партии. Устройства
 * обращаются к нему по локальной сети и получают ключ автоматически —
 * без копирования отпечатков вручную.
 *
 *   bun packages/server/src/modules/license/cli/vendor-server.ts --port 9000
 *   bun .../vendor-server.ts --port 9000 --host 192.168.1.10 --token-file licenses/private/vendor-token
 *
 * Выпуск — только с токеном участка (`Authorization: Bearer …`): без него
 * любой, кто достучится до порта, получил бы ключ для своего оборудования
 * (аудит 2026-10). Токен берётся из `--token-file` или `VENDOR_TOKEN`; если
 * его нет — создаётся на время работы и печатается для provision.sh.
 *
 * Поднимать по-прежнему только в изолированной сети сборочного участка.
 */
import { createHash, createPrivateKey, randomBytes, timingSafeEqual, type KeyObject } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { signLicense } from '../license.format';
import { generateLicenseId } from './license-id';

const PRIVATE_PATH = resolve(process.cwd(), 'licenses/private/vendor-private.pem');
const REGISTRY_PATH = resolve(process.cwd(), 'licenses/registry.jsonl');

interface IssueRequest {
  hwid?: string;
  customer?: string | null;
  note?: string | null;
}

export interface VendorServerOptions {
  /** 0 — свободный порт (тесты). */
  port: number;
  /** Адрес прослушивания; по умолчанию все интерфейсы. */
  hostname?: string;
  privateKey: KeyObject;
  /** Токен участка: provision.sh передаёт его в `Authorization: Bearer`. */
  token: string;
  registryPath: string;
  /** Строка в консоль о каждом выпуске. */
  onIssued?: (line: string) => void;
}

/** Запускает сервер выпуска; выделено из main для теста. */
export function startVendorServer(options: VendorServerOptions): ReturnType<typeof Bun.serve> {
  const expectedToken = digest(options.token);
  let issued = 0;

  return Bun.serve({
    port: options.port,
    ...(options.hostname ? { hostname: options.hostname } : {}),
    async fetch(request) {
      const url = new URL(request.url);

      if (url.pathname === '/health') {
        return Response.json({ status: 'ok' });
      }

      if (url.pathname !== '/issue' || request.method !== 'POST') {
        return new Response('Not Found', { status: 404 });
      }

      if (!authorized(request, expectedToken)) {
        return Response.json({ error: 'Нужен токен сборочного участка (--vendor-token у provision.sh)' }, { status: 401 });
      }

      let body: IssueRequest;
      try {
        body = (await request.json()) as IssueRequest;
      } catch {
        return Response.json({ error: 'Некорректный JSON' }, { status: 400 });
      }

      const hwid = parseHwid(body.hwid);
      if (!hwid) {
        return Response.json({ error: 'Ожидается hwid вида "cpu|mac|sd"' }, { status: 400 });
      }

      const missing = Object.values(hwid).filter((v) => v === '').length;
      if (missing > 1) {
        // Такой ключ не подтвердится даже на этом же устройстве.
        return Response.json({ error: `Недоступно ${missing} компонента отпечатка из 3` }, { status: 400 });
      }

      const payload = {
        v: 1 as const,
        id: generateLicenseId(),
        hwid,
        issued: new Date().toISOString(),
      };

      const key = signLicense(payload, options.privateKey);

      // Реестр пополняется до ответа: ключ, не попавший в реестр,
      // невозможно связать с клиентом при обращении в поддержку.
      await appendToRegistry(options.registryPath, {
        id: payload.id,
        hwid: body.hwid ?? '',
        issued: payload.issued,
        customer: body.customer ?? null,
        note: body.note ?? null,
        replacesId: null,
      });

      issued += 1;
      options.onIssued?.(`[${issued}] ${payload.id}  ${hwid.cpuSerial.slice(0, 16)}…  ${body.customer ?? '—'}\n`);

      return Response.json({ key, id: payload.id });
    },
  });
}

async function main(): Promise<void> {
  const port = Number(parseArg('--port') ?? 9000);
  const hostname = parseArg('--host');

  let privateKeyPem: string;
  try {
    privateKeyPem = await readFile(PRIVATE_PATH, 'utf8');
  } catch {
    process.stderr.write(`Не найден приватный ключ: ${PRIVATE_PATH}\n`);
    process.exit(1);
  }

  const tokenFile = parseArg('--token-file');
  let token = process.env.VENDOR_TOKEN?.trim() ?? '';
  if (tokenFile) token = (await readFile(tokenFile, 'utf8')).trim();
  const generated = token.length === 0;
  // 192 бита: перебор через сеть участка невозможен.
  if (generated) token = randomBytes(24).toString('base64url');

  startVendorServer({
    port,
    hostname,
    privateKey: createPrivateKey(privateKeyPem),
    token,
    registryPath: REGISTRY_PATH,
    onIssued: (line) => process.stdout.write(line),
  });

  process.stdout.write(
    `Сервер выпуска лицензий слушает ${hostname ?? '*'}:${port}\n` +
      `Реестр: ${REGISTRY_PATH}\n` +
      (generated ? `Токен участка (действует до остановки сервера): ${token}\n` : 'Токен участка — из файла или VENDOR_TOKEN\n') +
      `\nНа устройстве (токен не попадёт в историю команд — из переменной):\n` +
      `  sudo REFLEX_VENDOR_TOKEN=<токен> ./deploy/factory/provision.sh --vendor-host <ip-этой-машины>:${port} ...\n\n`,
  );
}

/** Сравнение за постоянное время — по SHA-256, чтобы длины совпадали всегда. */
function authorized(request: Request, expected: Buffer): boolean {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return false;
  return timingSafeEqual(digest(match[1]!.trim()), expected);
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function parseHwid(value: string | undefined): { cpuSerial: string; mac: string; sdCid: string } | undefined {
  if (!value) return undefined;

  const parts = value.split('|').map((p) => p.trim());
  if (parts.length !== 3) return undefined;

  return { cpuSerial: parts[0] ?? '', mac: parts[1] ?? '', sdCid: parts[2] ?? '' };
}

interface RegistryEntry {
  id: string;
  hwid: string;
  issued: string;
  customer: string | null;
  note: string | null;
  replacesId: string | null;
}

async function appendToRegistry(path: string, entry: RegistryEntry): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(entry)}\n`, 'utf8');
}

function parseArg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

if (import.meta.main) void main();
