import { describe, expect, test } from 'bun:test';
import { findUiTextViolations } from './check-ui-localization';

describe('UI localization AST check', () => {
  test('ignores Cyrillic in line, block, and JSX comments', () => {
    const source = [
      '// Русский комментарий',
      '/* Многострочный',
      '   комментарий на русском */',
      'const View = () => <div>{/* комментарий внутри JSX */}Hello</div>;',
    ].join(String.fromCharCode(10));
    expect(findUiTextViolations('fixture.tsx', source)).toEqual([]);
  });

  test('rejects Cyrillic JSX text and JSX string attributes', () => {
    const source = 'const View = () => <button title="Сохранить">Открыть</button>;';
    expect(findUiTextViolations('fixture.tsx', source).map((item) => item.text)).toEqual([
      'Сохранить',
      'Открыть',
    ]);
  });

  test('rejects Cyrillic string and template literals in client code', () => {
    const source = [
      "const label = 'Повторить';",
      "const title = `Ошибка: ${code}`;",
    ].join(String.fromCharCode(10));
    expect(findUiTextViolations('fixture.ts', source).map((item) => item.text)).toEqual([
      'Повторить',
      'Ошибка:',
    ]);
  });

  test('does not treat English UI text as a violation', () => {
    expect(findUiTextViolations('fixture.tsx', 'const View = () => <button>Retry</button>;')).toEqual([]);
  });
});
