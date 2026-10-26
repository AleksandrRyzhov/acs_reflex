import { Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';

/**
 * Раздел формы: иконка и заголовок, поля под ними; соседние разделы разделены
 * линией (`rx-form-section`). Один на все формы — сотрудник, устройство, правила
 * рассылок, фильтр журнала (раньше — четыре одинаковые копии).
 * Иконка — без плашки (`rx-section-icon`): раздел живёт внутри блока со своей иконкой.
 */
export function FormSection({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Stack gap="sm" className="rx-form-section">
      <Group gap={8} wrap="nowrap">
        <span className="rx-section-icon">{icon}</span>
        <Text fw={600} size="sm">
          {title}
        </Text>
      </Group>
      {children}
    </Stack>
  );
}
