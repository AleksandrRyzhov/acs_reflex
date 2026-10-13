/*
 * Номер документа отчёта (шаг 143, ADR-0030, п. 4): 60 случайных бит в 12
 * символах base32 Крокфорда. Хранится без дефисов, показывается `XXXX-XXXX-XXXX`.
 * Алфавит без I, L, O, U: номер читают с бумаги и вводят руками.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 12;
const RANDOM_BYTES = 8;

/** Номер без дефисов — как в `report_documents.id` и CHECK миграции. */
export const DOCUMENT_NUMBER_PATTERN = /^[0-9A-HJKMNP-TV-Z]{12}$/;

/** 60 старших бит из 8 случайных байт → 12 символов. */
export function generateDocumentNumber(random: Uint8Array): string {
  if (random.length !== RANDOM_BYTES) throw new Error(`Document number needs ${RANDOM_BYTES} random bytes`);
  let value = 0n;
  for (const byte of random) value = (value << 8n) | BigInt(byte);
  value >>= 4n;
  let result = '';
  for (let index = LENGTH - 1; index >= 0; index--) {
    result += ALPHABET[Number((value >> BigInt(index * 5)) & 31n)];
  }
  return result;
}

/** `ABCDEFGHJKMN` → `ABCD-EFGH-JKMN`. */
export function formatDocumentNumber(number: string): string {
  return `${number.slice(0, 4)}-${number.slice(4, 8)}-${number.slice(8, 12)}`;
}

/**
 * Номер в любом виде → без дефисов, или `null`. Регистр не важен, дефисы и
 * пробелы игнорируются; `I`/`L` читаются как `1`, `O` — как `0` (правило
 * Крокфорда: их путают при вводе с бумаги).
 */
export function parseDocumentNumber(input: string): string | null {
  const normalized = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  return DOCUMENT_NUMBER_PATTERN.test(normalized) ? normalized : null;
}
