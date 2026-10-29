/*
 * Оригинал документа отчёта (шаг 208, ADR-0041): сервер хранит PDF,
 * зашифрованный ключом, который есть только в QR-коде документа —
 * `<адрес>/verify/<номер>#<ключ>`. Ключ — во фрагменте адреса: браузер не
 * шлёт его на сервер при открытии страницы.
 */
import { z } from 'zod';
import { parseDocumentNumber } from './document-number';

/** Ключ оригинала — 16 случайных байт в base64url без `=`. */
export const REPORT_ORIGINAL_KEY_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** Префикс QR без адреса сервера (ADR-0030, п. 6): `reflex:doc:<номер>#<ключ>`. */
export const REPORT_DOCUMENT_URI_PREFIX = 'reflex:doc:';

/**
 * Есть ли что открыть: `available` — файл на месте, `expired` — старше срока
 * хранения, `missing` — не сохранялся (документ до ADR-0041, оригиналы
 * выключены, не хватило места, сбой записи).
 */
export type ReportOriginalState = 'available' | 'expired' | 'missing';

/** Тело `POST /verify/:number/original`. */
export const reportOriginalRequestSchema = z.object({
  key: z.string().regex(REPORT_ORIGINAL_KEY_PATTERN),
});
export type ReportOriginalRequest = z.infer<typeof reportOriginalRequestSchema>;

/** Ключ из фрагмента адреса (`#…` или без `#`), или `null`. */
export function parseOriginalKey(fragment: string): string | null {
  const key = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  return REPORT_ORIGINAL_KEY_PATTERN.test(key) ? key : null;
}

/**
 * Текст QR-кода или ввод с бумаги → номер и ключ. Понимает адрес
 * `…/verify/<номер>#<ключ>`, `reflex:doc:<номер>#<ключ>` и просто номер
 * в любом виде (`parseDocumentNumber`). Испорченный ключ — `key: null`:
 * номер всё равно проверяется.
 */
export function parseVerifyLink(text: string): { number: string; key: string | null } | null {
  const trimmed = text.trim();
  const hashAt = trimmed.indexOf('#');
  const body = hashAt === -1 ? trimmed : trimmed.slice(0, hashAt);
  const key = hashAt === -1 ? null : parseOriginalKey(trimmed.slice(hashAt + 1));

  let numberText = body;
  if (body.toLowerCase().startsWith(REPORT_DOCUMENT_URI_PREFIX)) {
    numberText = body.slice(REPORT_DOCUMENT_URI_PREFIX.length);
  } else {
    const path = /\/verify\/([^/?]+)\/?(?:\?.*)?$/i.exec(body);
    if (path) numberText = path[1]!;
  }

  const number = parseDocumentNumber(numberText);
  return number === null ? null : { number, key };
}
