import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import type { Hwid } from './hwid.types';

/**
 * Формат лицензионного ключа.
 *
 * Ключ = base64url(JSON полезной нагрузки) + '.' + base64url(подпись Ed25519).
 * Структура повторяет JWT по духу, но без заголовка: алгоритм здесь
 * всегда один, а поле `alg` в JWT исторически служило источником
 * уязвимостей (подмена на `none`).
 *
 * Лицензия бессрочная и безлимитная: она либо есть, либо нет.
 * Поля срока и лимитов намеренно отсутствуют — их нечем было бы
 * проверять, а присутствие в формате провоцировало бы их появление.
 */

/** Полезная нагрузка ключа. */
export interface LicensePayload {
  /** Версия формата — на случай будущей смены структуры. */
  v: 1;
  /** Идентификатор лицензии для учёта у вендора. */
  id: string;
  /** Отпечаток оборудования, для которого выдан ключ. */
  hwid: Hwid;
  /** Дата выпуска, ISO 8601. Информационное поле. */
  issued: string;
}

// Названия организации в ключе намеренно нет: оно меняется
// (перепродажа, ребрендинг), а подписанное значение потребовало бы
// нового ключа при каждом переименовании. Название задаётся
// в интерфейсе и хранится в БД.

export class LicenseFormatError extends Error {}

/** Подписывает полезную нагрузку приватным ключом вендора. */
export function signLicense(payload: LicensePayload, privateKey: KeyObject): string {
  const body = toBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const signature = sign(null, Buffer.from(body, 'utf8'), privateKey);

  return `${body}.${toBase64Url(signature)}`;
}

/**
 * Проверяет подпись и возвращает полезную нагрузку.
 *
 * Бросает LicenseFormatError при любой проблеме: повреждённый ключ,
 * неверная подпись, неизвестная версия формата. Вызывающий код
 * не должен различать причины — для пользователя все они означают
 * «ключ не подходит».
 */
export function verifyLicense(key: string, publicKey: KeyObject): LicensePayload {
  const normalized = normalizeKey(key);
  const separator = normalized.indexOf('.');

  if (separator <= 0 || separator === normalized.length - 1) {
    throw new LicenseFormatError('Ключ должен состоять из двух частей, разделённых точкой');
  }

  const body = normalized.slice(0, separator);
  const signature = normalized.slice(separator + 1);

  let signatureBytes: Buffer;
  try {
    signatureBytes = fromBase64Url(signature);
  } catch {
    throw new LicenseFormatError('Подпись повреждена');
  }

  if (!verify(null, Buffer.from(body, 'utf8'), publicKey, signatureBytes)) {
    throw new LicenseFormatError('Подпись не соответствует содержимому ключа');
  }

  let payload: LicensePayload;
  try {
    payload = JSON.parse(fromBase64Url(body).toString('utf8')) as LicensePayload;
  } catch {
    throw new LicenseFormatError('Содержимое ключа повреждено');
  }

  assertValidPayload(payload);
  return payload;
}

/**
 * Приводит введённый пользователем ключ к каноническому виду.
 *
 * Ключ диктуют по телефону и копируют из писем, поэтому убираем
 * пробелы и переносы строк, которые почтовые клиенты вставляют
 * при переносе длинных строк.
 */
export function normalizeKey(key: string): string {
  return key.replace(/\s+/g, '');
}

function assertValidPayload(payload: LicensePayload): void {
  if (payload?.v !== 1) {
    throw new LicenseFormatError('Неподдерживаемая версия формата ключа');
  }

  const { hwid } = payload;
  if (!hwid || typeof hwid.cpuSerial !== 'string' || typeof hwid.mac !== 'string' || typeof hwid.sdCid !== 'string') {
    throw new LicenseFormatError('В ключе отсутствует отпечаток оборудования');
  }

  if (typeof payload.id !== 'string' || payload.id.length === 0) {
    throw new LicenseFormatError('В ключе отсутствует идентификатор лицензии');
  }
}

/** Загружает публичный ключ вендора из base64-строки (SPKI DER). */
export function loadPublicKey(base64: string): KeyObject {
  return createPublicKey({
    key: Buffer.from(base64, 'base64'),
    format: 'der',
    type: 'spki',
  });
}

// base64url, а не обычный base64: ключ попадает в URL и в письма,
// где символы '+' и '/' искажаются.
function toBase64Url(buffer: Buffer): string {
  return buffer.toString('base64url');
}

function fromBase64Url(value: string): Buffer {
  return Buffer.from(value, 'base64url');
}
