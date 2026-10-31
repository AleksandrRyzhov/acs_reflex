import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';

/** Пара ключ + сертификат для `server.https` Vite. */
export interface DevTls {
  readonly key: Buffer;
  readonly cert: Buffer;
}

/**
 * HTTPS dev-клиента (шаг 229): микрофон и звук терминала (AudioWorklet) браузер
 * даёт только в защищённом контексте — HTTPS или `localhost`. Страница с
 * телефона по `http://192.168.x.x:5173` их не получала.
 *
 * Сертификат самоподписанный, как у устройства в production
 * (`deploy/factory/provision.sh`): ECDSA P-256, в SAN — `localhost`, имя
 * компьютера и текущие IPv4. Адреса сменились — сертификат пересоздаётся при
 * следующем запуске. Лежит в `.cache/dev-tls/` (вне репозитория).
 *
 * `openssl` нет — `null`: клиент поднимается по HTTP, как раньше, с
 * предупреждением в консоли (звук и микрофон — только на `localhost`).
 */
export function ensureDevTls(dir: string): DevTls | null {
  const keyPath = join(dir, 'key.pem');
  const certPath = join(dir, 'cert.pem');
  const sanPath = join(dir, 'san.txt');
  const san = currentSan();

  const fresh =
    existsSync(keyPath) && existsSync(certPath) && existsSync(sanPath) && readFileSync(sanPath, 'utf8') === san;
  if (!fresh) {
    mkdirSync(dir, { recursive: true });
    try {
      execFileSync(
        'openssl',
        [
          'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
          '-days', '825', '-subj', '/CN=reflex-dev', '-addext', `subjectAltName=${san}`,
          '-keyout', keyPath, '-out', certPath,
        ],
        { stdio: 'ignore' },
      );
    } catch {
      console.warn(
        '[dev-tls] openssl not found: client runs on plain HTTP, microphone and terminal sound work only on localhost',
      );
      return null;
    }
    writeFileSync(sanPath, san);
  }
  return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
}

/** `DNS:localhost,DNS:<имя>,DNS:<имя>.local,IP:127.0.0.1,IP:<адреса в сети>`. */
function currentSan(): string {
  const name = hostname().toLowerCase();
  const ips = Object.values(networkInterfaces())
    .flat()
    .filter((address) => address !== undefined && address.family === 'IPv4' && !address.internal)
    .map((address) => address!.address)
    .sort();
  return [
    'DNS:localhost',
    `DNS:${name}`,
    `DNS:${name}.local`,
    'IP:127.0.0.1',
    ...ips.map((ip) => `IP:${ip}`),
  ].join(',');
}
