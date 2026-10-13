#!/usr/bin/env bun
/**
 * Запись лицензии в базу устройства.
 *
 * Используется при фабричной подготовке: ключ выпускается на машине
 * вендора и устанавливается здесь, чтобы заказчик получил готовое
 * устройство и не вводил ключ вручную.
 *
 *   bun packages/server/src/modules/license/cli/install-license.ts --key "eyJ2..."
 *
 * Администратор при этом НЕ создаётся: пароль задаёт заказчик
 * при первом входе, вендор его знать не должен. Зато выпускается код
 * первичной настройки — его печатают на наклейке устройства и в паспорте
 * изделия: без кода форму создания администратора занял бы первый, кто
 * откроет адрес устройства в сети заказчика. Последняя строка вывода —
 * `SETUP_CODE=…` — для provision.sh.
 */
import { readFile } from 'node:fs/promises';
import { SerialPrismaPg } from '../../../database/serial-prisma-pg';
import { PrismaClient } from '../../../../generated/prisma/client';
import { readHwidFromSystem } from '../hwid.reader';
import { HWID_COMPONENTS, HWID_UNAVAILABLE, type Hwid } from '../hwid.types';
import { LicenseFormatError, loadPublicKey, verifyLicense } from '../license.format';
import { issueSetupCode } from '../setup-code';

async function main(): Promise<void> {
  const key = parseKeyArg(process.argv.slice(2));
  if (!key) fail('Укажите ключ: --key "eyJ2..."');

  const publicKeyBase64 = process.env.LICENSE_PUBLIC_KEY;
  if (!publicKeyBase64) fail('LICENSE_PUBLIC_KEY не задан в окружении');

  // 1. Подпись
  let payload;
  try {
    payload = verifyLicense(key, loadPublicKey(publicKeyBase64));
  } catch (error) {
    fail(
      error instanceof LicenseFormatError
        ? `Ключ отклонён: ${error.message}`
        : `Не удалось проверить ключ: ${String(error)}`,
    );
  }

  // 2. Соответствие оборудованию — проверяем здесь, а не только
  // при старте сервера: иначе брак обнаружился бы уже у заказчика.
  const actual = await readHwid();
  const matched = HWID_COMPONENTS.filter(
    (c) =>
      payload.hwid[c] !== HWID_UNAVAILABLE &&
      actual[c] !== HWID_UNAVAILABLE &&
      payload.hwid[c] === actual[c],
  );

  if (matched.length < 2) {
    fail(
      `Ключ выдан для другого оборудования (совпало ${matched.length} из 3).\n` +
        `  В ключе:    ${payload.hwid.cpuSerial}|${payload.hwid.mac}|${payload.hwid.sdCid}\n` +
        `  На железе:  ${actual.cpuSerial}|${actual.mac}|${actual.sdCid}`,
    );
  }

  // 3. Запись
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) fail('DATABASE_URL не задан в окружении');

  const prisma = new PrismaClient({ adapter: new SerialPrismaPg({ connectionString }) });

  try {
    const existing = await prisma.license.findUnique({ where: { id: 1 } });
    if (existing) {
      fail(`Устройство уже активировано лицензией ${existing.licenseId}`);
    }

    await prisma.license.create({
      data: {
        id: 1,
        licenseKey: key,
        licenseId: payload.id,
        hwidCpuSerial: payload.hwid.cpuSerial,
        hwidMac: payload.hwid.mac,
        hwidSdCid: payload.hwid.sdCid,
        // Совпадение 2 из 3 на производстве означает брак сборки,
        // а не замену железа, поэтому grace-период не начинаем.
        degradedSince: null,
      },
    });

    process.stdout.write(`Лицензия ${payload.id} установлена\n`);

    const setup = await issueSetupCode(prisma);
    if (setup.kind !== 'issued') fail(`Код настройки не выпущен: ${setup.kind}`);
    process.stdout.write(`Код настройки (наклейка на корпус и паспорт изделия): ${setup.code}\n`);
    process.stdout.write(`SETUP_CODE=${setup.code}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

/**
 * Отпечаток текущего оборудования.
 *
 * В разработке берётся из файла: на Windows нужных путей нет.
 * В production подмена игнорируется независимо от переменной окружения —
 * иначе лицензирование обходилось бы одним файлом рядом с приложением.
 */
async function readHwid(): Promise<Hwid> {
  const devFile = process.env.NODE_ENV === 'production' ? undefined : process.env.DEV_HWID_FILE;

  if (devFile) {
    try {
      const parsed = JSON.parse(await readFile(devFile, 'utf8')) as Partial<Hwid>;
      process.stderr.write(`Отпечаток взят из ${devFile} (режим разработки)
`);
      return {
        cpuSerial: parsed.cpuSerial ?? HWID_UNAVAILABLE,
        mac: parsed.mac ?? HWID_UNAVAILABLE,
        sdCid: parsed.sdCid ?? HWID_UNAVAILABLE,
      };
    } catch {
      // Файла нет или он повреждён — читаем настоящее железо.
    }
  }

  return readHwidFromSystem();
}

function parseKeyArg(argv: string[]): string | undefined {
  const index = argv.indexOf('--key');
  return index >= 0 ? argv[index + 1] : undefined;
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

void main();
