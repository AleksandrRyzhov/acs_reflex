import { Group, Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';

export interface PageHeaderProps {
  title: ReactNode;
  /** Строка под заголовком: что это за экран или счётчик записей. */
  description?: ReactNode;
  /** Над заголовком: ссылка «← назад» или бейдж раздела. */
  above?: ReactNode;
  actions?: ReactNode;
}

/**
 * Заголовок экрана с действиями справа (шаг 45). Любой экран начинается
 * с него — не собирай заголовок из Title и Group вручную (docs/ui/DESIGN.md).
 */
export function PageHeader({ title, description, above, actions }: PageHeaderProps) {
  return (
    <Group justify="space-between" align="flex-end" gap="md" mb={4} wrap="wrap">
      <Stack gap={6} style={{ minWidth: 0 }}>
        {above}
        {typeof title === 'string' ? <Title order={2}>{title}</Title> : title}
        {description && (
          <Text size="sm" c="dimmed">
            {description}
          </Text>
        )}
      </Stack>
      {actions && (
        <Group gap="sm" wrap="wrap">
          {actions}
        </Group>
      )}
    </Group>
  );
}
