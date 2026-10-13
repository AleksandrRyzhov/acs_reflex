#!/usr/bin/env bun
/**
 * Одна команда для активации в разработке.
 *
 * Генерирует тестовую лицензию и сразу активирует систему в БД,
 * минуя CLI issue/keygen. Создаёт также администратора и — в пустой
 * базе — стартовые справочники, как боевая активация.
 *
 * Работает ТОЛЬКО в development, в production выбросит ошибку.
 *
 * Требует:
 *   - NODE_ENV=development
 *   - DATABASE_URL с live БД
 *   - LICENSE_PUBLIC_KEY в .env (может быть фиксированным test-ключом)
 *
 *   bun packages/server/src/modules/license/cli/dev-activate.ts \
 *     --login admin \
 *     --password admin123
 */

import { SerialPrismaPg } from '../../../database/serial-prisma-pg';
import { PrismaClient } from '../../../../generated/prisma/client';
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { seedDirectories } from '../activation.seed';
import type { Hwid } from '../hwid.types';
import { type LicensePayload, signLicense } from '../license.format';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  process.stderr.write('✗ DATABASE_URL не задан\n');
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new SerialPrismaPg({ connectionString: databaseUrl }),
});

async function main(): Promise<void> {
  // Защита: работает только в dev
  if (process.env.NODE_ENV !== 'development') {
    fail('Этот скрипт работает только в development (NODE_ENV=development)');
  }

  const args = parseArgs(process.argv.slice(2));

  // Тестовый HWID из .hwid.dev.json или значения по умолчанию
  const hwid = await loadDevHwid();

  // Приватный ключ: либо существует, либо генерируем test-вариант
  const privatePem = await loadOrGeneratePrivateKey();

  // Создаём тестовую лицензию
  const payload: LicensePayload = {
    v: 1,
    id: `DEV-${Date.now()}`,
    hwid,
    issued: new Date().toISOString(),
  };

  const licenseKey = signLicense(payload, createPrivateKey(privatePem));

  // Удаляем старую лицензию если есть
  await prisma.license.deleteMany({});

  // Создаём новую
  await prisma.license.create({
    data: {
      id: 1,
      licenseKey,
      licenseId: payload.id,
      hwidCpuSerial: hwid.cpuSerial,
      hwidMac: hwid.mac,
      hwidSdCid: hwid.sdCid,
      degradedSince: null,
    },
  });

  // Создаём администратора, если нужен
  if (args.login && args.password) {
    // Удаляем старого
    await prisma.user.deleteMany({});

    await prisma.user.create({
      data: {
        login: args.login,
        passwordHash: await Bun.password.hash(args.password),
        displayName: 'Dev Administrator',
        isSuperadmin: true,
        isActive: true,
      },
    });

    process.stdout.write(`
✓ Администратор создан
  Логин:    ${args.login}
  Пароль:   ${args.password}
`);
  }

  // Справочники — как у боевой активации (activation.seed.ts): иначе в
  // разработке нельзя завести сотрудника, пока не создашь подразделение,
  // расписание и группу руками. Только в пустую базу — повторный dev:setup
  // данные разработчика не трогает.
  if ((await prisma.department.count()) === 0) {
    await prisma.$transaction((tx) => seedDirectories(tx as never));
    process.stdout.write(`
✓ Справочники заполнены: подразделения, должности, расписание 24/7, группа «Всегда»
`);
  }

  process.stdout.write(`
✓ Система активирована в dev-режиме

  ID лицензии: ${payload.id}
  HWID:        ${hwid.cpuSerial}|${hwid.mac}|${hwid.sdCid}

Готово. Запустите: bun run dev
`);

  await prisma.$disconnect();
}

async function loadDevHwid(): Promise<Hwid> {
  const devHwidFile = process.env.DEV_HWID_FILE;

  if (devHwidFile) {
    try {
      const content = await readFile(devHwidFile, 'utf8');
      const data = JSON.parse(content);
      return {
        cpuSerial: data.cpuSerial ?? 'dev-cpu-serial',
        mac: data.mac ?? 'de:ad:be:ef:00:00',
        sdCid: data.sdCid ?? 'dev-sd-cid-0000000000',
      };
    } catch {
      // Падает если файла нет — используем значения по умолчанию
    }
  }

  return {
    cpuSerial: 'dev-cpu-serial',
    mac: 'de:ad:be:ef:00:00',
    sdCid: 'dev-sd-cid-0000000000',
  };
}

async function loadOrGeneratePrivateKey(): Promise<string> {
  const privateKeyPath = resolve(process.cwd(), 'licenses/private/vendor-private.pem');

  try {
    return await readFile(privateKeyPath, 'utf8');
  } catch {
    // Нет существующего ключа — генерируем test-версию
    const { privateKey } = generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

    // Сохраняем для переиспользования
    try {
      await writeFile(privateKeyPath, pem, { mode: 0o600 });
    } catch {
      // Возможно, нет прав на каталог — но пем в памяти уже есть
    }

    return pem;
  }
}

interface Args {
  login?: string;
  password?: string;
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

function fail(message: string): never {
  process.stderr.write(`✗ ${message}\n`);
  process.exit(1);
}

void main().catch((e) => {
  process.stderr.write(`✗ Ошибка: ${e.message}\n`);
  process.exit(1);
});
