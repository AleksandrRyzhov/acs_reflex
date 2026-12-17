import { describe, expect, it } from 'bun:test';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Тест-сторож ADR-0049, п. 4: код события производителя (`major`/`minor` ISAPI)
 * читают только драйвер и приём. Журнал, отчёты, рассылки, фотоконтроль,
 * «кто где» и клиент работают с видом события (`kind`). Второй производитель —
 * таблица перевода в его драйвере, а не ветка в отчёте.
 *
 * Список разрешённых мест закрытый: новое место — правка здесь и обоснование в
 * ревью. Спеки не проверяются: их вставки пишут строку так, как её пишет приём.
 */
const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

const SOURCES = ['packages/server/src', 'packages/shared/src', 'packages/client/src'];

const ALLOWED: readonly RegExp[] = [
  // Драйвер ISAPI и скрипты разведки — говорят с терминалом его кодами.
  /^packages\/server\/src\/modules\/devices\/driver\//,
  /^packages\/server\/src\/modules\/devices\/cli\//,
  // ZKTeco Push: приём rtlog и протокол (ADR-0053).
  /^packages\/server\/src\/modules\/devices\/zkteco\//,
  // Приём: нормализация, курсор, поток-сигнал, запись строки с сырыми колонками.
  /^packages\/server\/src\/modules\/devices\/events\//,
  // Список колонок журнала и архива — копируется как есть.
  /^packages\/server\/src\/modules\/events\/events-source\.sql\.ts$/,
  // Показ кода производителя для диагностики — подсказка в журнале.
  /^packages\/server\/src\/modules\/events\/raw-event-code\.ts$/,
  // Фейковые терминалы и фикстуры пишут строку, как её пишет приём.
  /^packages\/server\/src\/testing\//,
];

const VENDOR_CODE = /\b(major|minor)\b/;
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*|\{\/\*)/;

/** Строки кода (не комментарии), где встречается код производителя. */
export function vendorCodeLines(source: string): number[] {
  return source.split('\n').flatMap((line, index) => (!COMMENT_LINE.test(line) && VENDOR_CODE.test(line) ? [index + 1] : []));
}

function violations(): string[] {
  const found: string[] = [];
  for (const dir of SOURCES) {
    for (const file of new Glob('**/*.{ts,tsx}').scanSync({ cwd: `${ROOT}${dir}` })) {
      const path = `${dir}/${file.replaceAll('\\', '/')}`;
      if (path.endsWith('.spec.ts') || ALLOWED.some((allowed) => allowed.test(path))) continue;
      for (const line of vendorCodeLines(readFileSync(`${ROOT}${path}`, 'utf8'))) found.push(`${path}:${line}`);
    }
  }
  return found;
}

describe('коды производителя вне драйвера (ADR-0049)', () => {
  it('коды производителя — только в драйвере и приёме', () => {
    expect(violations()).toEqual([]);
  });

  it('сторож видит нарушение', () => {
    const report = [
      '/** Код `major`/`minor` в комментарии — не нарушение. */',
      "const kind = EVENT_KINDS[row.kind];",
      '  if (row.major === 0x5 && row.minor === 0x4b) return true;',
      "  where: { major: 0x5 },",
    ].join('\n');
    expect(vendorCodeLines(report)).toEqual([3, 4]);
  });

  it('сторож читает исходники, а не пустоту', () => {
    let files = 0;
    for (const dir of SOURCES) files += [...new Glob('**/*.{ts,tsx}').scanSync({ cwd: `${ROOT}${dir}` })].length;
    expect(files).toBeGreaterThan(500);
  });
});
