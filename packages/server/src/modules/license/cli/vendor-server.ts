#!/usr/bin/env bun
/**
 * Сервер выпуска лицензий.
 *
 * Запускается НА МАШИНЕ ВЕНДОРА во время сборки партии. Устройства
 * обращаются к нему по локальной сети и получают ключ автоматически —
 * без копирования отпечатков вручную.
 *
 *   bun packages/server/src/modules/license/cli/vendor-server.ts --port 9000
 *
 * ВАЖНО: поднимать только в изолированной сети сборочного участка.
 * Аутентификации нет: любой, кто достучится до порта, получит ключ
 * для своего оборудования.
 */
import { createPrivateKey } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { signLicense } from '../license.format';

const PRIVATE_PATH = resolve(process.cwd(), 'licenses/private/vendor-private.pem');
const REGISTRY_PATH = resolve(process.cwd(), 'licenses/registry.jsonl');

interface IssueRequest {
  hwid?: string;
  customer?: string | null;
  note?: string | null;
}

async function main(): Promise<void> {
  const port = Number(parseArg('--port') ?? 9000);

  let privateKeyPem: string;
  try {
    privateKeyPem = await readFile(PRIVATE_PATH, 'utf8');
  } catch {
    process.stderr.write(`Не найден приватный ключ: ${PRIVATE_PATH}\n`);
    process.exit(1);
  }

  const privateKey = createPrivateKey(privateKeyPem);
  let issued = 0;

  Bun.serve({
    port,
    async fetch(request) {
      const url = new URL(request.url);

      if (url.pathname === '/health') {
        return Response.json({ status: 'ok', issued });
      }

      if (url.pathname !== '/issue' || request.method !== 'POST') {
        return new Response('Not Found', { status: 404 });
      }

      let body: IssueRequest;
      try {
        body = (await request.json()) as IssueRequest;
      } catch {
        return Response.json({ error: 'Некорректный JSON' }, { status: 400 });
      }

      const hwid = parseHwid(body.hwid);
      if (!hwid) {
        return Response.json(
          { error: 'Ожидается hwid вида "cpu|mac|sd"' },
          { status: 400 },
        );
      }

      const missing = Object.values(hwid).filter((v) => v === '').length;
      if (missing > 1) {
        // Такой ключ не подтвердится даже на этом же устройстве.
        return Response.json(
          { error: `Недоступно ${missing} компонента отпечатка из 3` },
          { status: 400 },
        );
      }

      const payload = {
        v: 1 as const,
        id: generateLicenseId(),
        hwid,
        issued: new Date().toISOString(),
      };

      const key = signLicense(payload, privateKey);

      // Реестр пополняется до ответа: ключ, не попавший в реестр,
      // невозможно связать с клиентом при обращении в поддержку.
      await appendToRegistry({
        id: payload.id,
        hwid: body.hwid ?? '',
        issued: payload.issued,
        customer: body.customer ?? null,
        note: body.note ?? null,
        replacesId: null,
      });

      issued += 1;
      process.stdout.write(
        `[${issued}] ${payload.id}  ${hwid.cpuSerial.slice(0, 16)}…  ${body.customer ?? '—'}\n`,
      );

      return Response.json({ key, id: payload.id });
    },
  });

  process.stdout.write(
    `Сервер выпуска лицензий слушает порт ${port}\n` +
      `Реестр: ${REGISTRY_PATH}\n\n` +
      `На устройстве:\n` +
      `  ./provision.sh --vendor-host <ip-этой-машины>:${port} --customer "ООО Ромашка"\n\n`,
  );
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

async function appendToRegistry(entry: RegistryEntry): Promise<void> {
  await mkdir(dirname(REGISTRY_PATH), { recursive: true });
  await appendFile(REGISTRY_PATH, `${JSON.stringify(entry)}\n`, 'utf8');
}

function generateLicenseId(): string {
  const year = new Date().getFullYear();
  const random = Math.random().toString(16).slice(2, 8).toUpperCase();
  return `LIC-${year}-${random}`;
}

function parseArg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

void main();
