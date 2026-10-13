#!/usr/bin/env bun
/**
 * Сброс счётчика попыток входа в базе разработки.
 *
 * Визуальные проверки UI логинятся снова и снова и быстро упираются в лимит
 * шага 24 (5 попыток за 15 минут с одного IP). Перезапуск сервера не спасает:
 * RateLimitService при холодном старте восстанавливает счётчик из таблицы
 * LoginAttempt. Скрипт очищает эту таблицу.
 *
 * Работает ТОЛЬКО в development, в production откажется.
 *
 *   bun packages/server/src/common/rate-limit/cli/reset-attempts.ts
 *   bun run ui:unlock
 */
import { SerialPrismaPg } from '../../../database/serial-prisma-pg';

import { PrismaClient } from '../../../../generated/prisma/client';

if (process.env.NODE_ENV === 'production') {
  console.error('Отказ: скрипт предназначен только для разработки.');
  process.exit(1);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('Не задан DATABASE_URL — проверь .env в корне репозитория.');
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new SerialPrismaPg({ connectionString }) });

try {
  const { count } = await prisma.loginAttempt.deleteMany();
  console.log(`Удалено записей о попытках входа: ${count}`);
  // Счётчик живёт в памяти процесса и подтягивается из БД только для IP,
  // которого сервис ещё не видел, — работающий сервер нужно перезапустить.
  console.log('Перезапусти сервер (bun run dev), иначе счётчик останется в памяти процесса.');
} finally {
  await prisma.$disconnect();
}
