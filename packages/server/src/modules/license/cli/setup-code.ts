#!/usr/bin/env bun
/**
 * Новый код первичной настройки — если наклейка потеряна или устройство
 * готовили до появления кода (аудит 2026-10). Прежний код перестаёт
 * действовать. Только пока главный администратор не создан.
 *
 * На устройстве, из каталога приложения (`.env` Bun читает сам):
 *
 *   cd /opt/reflex && sudo bun packages/server/src/modules/license/cli/setup-code.ts
 */
import { SerialPrismaPg } from '../../../database/serial-prisma-pg';
import { PrismaClient } from '../../../../generated/prisma/client';
import { issueSetupCode } from '../setup-code';

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) fail('DATABASE_URL не задан в окружении');

  const prisma = new PrismaClient({ adapter: new SerialPrismaPg({ connectionString }) });
  try {
    const result = await issueSetupCode(prisma);
    if (result.kind === 'noLicense') fail('Лицензия не записана: сначала install-license.ts');
    if (result.kind === 'alreadySetUp') fail('Главный администратор уже создан — код настройки не нужен');
    process.stdout.write(`Код настройки: ${result.code}\n`);
    process.stdout.write(`SETUP_CODE=${result.code}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

void main();
