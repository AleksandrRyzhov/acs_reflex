import { readFile, readdir } from 'node:fs/promises';
import { HWID_UNAVAILABLE, type Hwid } from './hwid.types';

/**
 * Чтение отпечатка оборудования из файловой системы Linux.
 *
 * Каждый компонент ищется по нескольким путям: они различаются между
 * Raspberry Pi OS, Armbian и сборками для разных плат Orange Pi.
 * Отсутствие источника — не ошибка: компонент просто помечается
 * недоступным и никогда не считается совпавшим.
 *
 * Сервер работает вне Docker именно ради этого чтения: в контейнере
 * эти пути пришлось бы пробрасывать, а проброс подменить проще,
 * чем пересобрать приложение.
 */

/** Серийный номер платы. Порядок от более специфичного к общему. */
const CPU_SERIAL_SOURCES = [
  // Raspberry Pi и большинство ARM-плат с device-tree.
  '/proc/device-tree/serial-number',
  '/sys/firmware/devicetree/base/serial-number',
  // Armbian на Allwinner (Orange Pi): серийник SoC.
  '/sys/class/sunxi_info/sys_info',
  // x86-платформы и виртуальные машины — требует прав root.
  '/sys/class/dmi/id/product_uuid',
  '/sys/class/dmi/id/board_serial',
];

/** CID SD-карты. Номер устройства зависит от контроллера. */
const SD_CID_SOURCES = [
  '/sys/block/mmcblk0/device/cid',
  '/sys/block/mmcblk1/device/cid',
  '/sys/block/mmcblk2/device/cid',
];

/** Путь к сетевым интерфейсам. */
const NET_DIR = '/sys/class/net';

/** Интерфейсы, чей MAC не идентифицирует железо. */
const VIRTUAL_INTERFACE_PREFIXES = ['lo', 'docker', 'veth', 'br-', 'virbr', 'tun', 'tap', 'wg'];

export async function readHwidFromSystem(): Promise<Hwid> {
  const [cpuSerial, mac, sdCid] = await Promise.all([
    readFirstAvailable(CPU_SERIAL_SOURCES),
    readPrimaryMac(),
    readFirstAvailable(SD_CID_SOURCES),
  ]);

  return { cpuSerial, mac, sdCid };
}

/** Возвращает содержимое первого доступного файла из списка. */
async function readFirstAvailable(paths: string[]): Promise<string> {
  for (const path of paths) {
    const value = await readTrimmed(path);
    if (value) return value;
  }
  return HWID_UNAVAILABLE;
}

async function readTrimmed(path: string): Promise<string> {
  try {
    const raw = await readFile(path, 'utf8');
    // Файлы device-tree заканчиваются нулевым байтом — его нужно убрать,
    // иначе значение не совпадёт со строкой из лицензии.
    return raw.replace(/\0/g, '').trim();
  } catch {
    // Файла нет или нет прав — компонент недоступен. Это штатная
    // ситуация: набор источников различается между платами.
    return HWID_UNAVAILABLE;
  }
}

/**
 * MAC первого физического интерфейса.
 *
 * Интерфейсы сортируются по имени, чтобы при нескольких сетевых
 * картах отпечаток не «прыгал» между перезагрузками из-за порядка
 * обнаружения устройств.
 */
async function readPrimaryMac(): Promise<string> {
  let interfaces: string[];
  try {
    interfaces = await readdir(NET_DIR);
  } catch {
    return HWID_UNAVAILABLE;
  }

  const physical = interfaces
    .filter((name) => !VIRTUAL_INTERFACE_PREFIXES.some((prefix) => name.startsWith(prefix)))
    .sort();

  for (const name of physical) {
    const mac = await readTrimmed(`${NET_DIR}/${name}/address`);
    // 00:00:00:00:00:00 выдают неинициализированные интерфейсы —
    // такое значение не идентифицирует оборудование.
    if (mac && mac !== '00:00:00:00:00:00') {
      return mac.toLowerCase();
    }
  }

  return HWID_UNAVAILABLE;
}
