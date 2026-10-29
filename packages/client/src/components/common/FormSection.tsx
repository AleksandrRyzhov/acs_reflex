import { Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';

export interface FormSectionProps {
  icon: ReactNode;
  title: string;
  /** Справа от заголовка: счётчик или статус (разделы идентификаторов в карточке сотрудника). */
  aside?: ReactNode;
  children: ReactNode;
}

/**
 * Раздел формы: иконка и заголовок, поля под ними; соседние разделы разделены
 * линией (`rx-form-section`). Один на все формы — сотрудник, устройство, правила
 * рассылок, фильтр журнала (раньше — четыре одинаковые копии).
 * Иконка — без плашки (`rx-section-icon`): раздел живёт внутри блока со своей иконкой.
 */
export function FormSection({ icon, title, aside, children }: FormSectionProps) {
  return (
    <Stack gap="sm" className="rx-form-section">
      <Group justify="space-between" gap="xs" wrap="nowrap" mih={22}>
        <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
          <span className="rx-section-icon">{icon}</span>
          <Text fw={600} size="sm" truncate>
            {title}
          </Text>
        </Group>
        {aside}
      </Group>
      {children}
    </Stack>
  );
}
