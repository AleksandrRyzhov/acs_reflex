/*
 * Документ отчёта (шаг 143, ADR-0030): что видит любой без входа в систему на
 * странице проверки. Только метаданные — ничего из содержимого отчёта.
 */

import type { ReportOriginalState } from './document-original';

export type ReportDocumentSource = 'manual' | 'schedule';

export interface ReportDocumentPublic {
  /** Номер без дефисов (`ABCDEFGHJKMN`); показывать — `formatDocumentNumber`. */
  readonly number: string;
  /** Строка, а не `ReportType`: документ переживает отчёт, которого больше нет в каталоге. */
  readonly reportType: string;
  readonly title: string;
  /** `ГГГГ-ММ-ДД` включительно; `null` — отчёт без периода. */
  readonly period: { readonly from: string; readonly to: string } | null;
  /** ISO. */
  readonly generatedAt: string;
  /** Снимок имени оператора на момент выгрузки. */
  readonly generatedByName: string;
  readonly source: ReportDocumentSource;
  readonly pageCount: number;
  readonly rowCount: number;
  /** SHA-256 файла, hex. */
  readonly sha256: string;
  /** Подпись проверена при чтении текущим ключом сервера. */
  readonly signatureValid: boolean;
  /** Публичный ключ Ed25519 (32 байта, base64url) — проверить подпись и без сервера. */
  readonly publicKey: string;
  /** Можно ли открыть оригинал по ключу из QR (ADR-0041). */
  readonly original: ReportOriginalState;
  /** ISO: до какого момента хранится оригинал; `null` — оригиналы не хранятся. */
  readonly originalKeptUntil: string | null;
}

/** Ответ `POST /verify` — файл совпал с выданным документом или нет. */
export type ReportVerifyResult =
  | { readonly match: true; readonly document: ReportDocumentPublic }
  | { readonly match: false };

/** Тело `POST /verify` — не больше (ADR-0030, п. 7). */
export const REPORT_VERIFY_MAX_BYTES = 25 * 1024 * 1024;
