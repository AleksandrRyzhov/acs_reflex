#!/usr/bin/env bun
/**
 * Генератор пары ключей вендора.
 *
 * Запускается ОДИН РАЗ при подготовке продукта к продаже.
 * Приватный ключ — главный секрет бизнеса: им подписываются все
 * лицензии. Его утечка означает, что кто угодно сможет выпускать
 * ключи к вашему ПО.
 *
 *   bun packages/server/src/modules/license/cli/keygen.ts
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const OUT_DIR = resolve(process.cwd(), 'licenses/private');
const PRIVATE_PATH = resolve(OUT_DIR, 'vendor-private.pem');

async function main(): Promise<void> {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');

  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const publicBase64 = (publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString(
    'base64',
  );

  await mkdir(dirname(PRIVATE_PATH), { recursive: true });
  // Права 0600: файл читает только владелец.
  await writeFile(PRIVATE_PATH, privatePem, { mode: 0o600 });

  process.stdout.write(`
Пара ключей создана.

ПРИВАТНЫЙ КЛЮЧ: ${PRIVATE_PATH}
  Храните в надёжном месте и сделайте резервную копию.
  Каталог licenses/private/ внесён в .gitignore.
  При утере выпускать новые лицензии будет нечем, а при утечке
  кто угодно сможет подписывать ключи к вашему ПО.

ПУБЛИЧНЫЙ КЛЮЧ — добавьте в .env сервера:

LICENSE_PUBLIC_KEY=${publicBase64}

`);
}

void main();
