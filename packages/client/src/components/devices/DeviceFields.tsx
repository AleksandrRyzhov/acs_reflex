import { Text } from '@mantine/core';
import type { ReactNode } from 'react';

/**
 * Подпись — значение; `null` — «—». Блоки страницы устройства; значение — текст или элемент (ссылка, бейдж).
 * Подпись над значением, а не слева: блоки стоят по четыре в ряд, и в две колонки подписи
 * вроде «Последний ответ терминала» ломались на три-четыре строки.
 */
export function DeviceFields({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="rx-fields">
      {rows.map(([label, value]) => (
        <div key={label} className="rx-field">
          <Text component="dt" size="xs" c="dimmed">
            {label}
          </Text>
          <Text component="dd" size="sm">
            {value ?? '—'}
          </Text>
        </div>
      ))}
    </dl>
  );
}
