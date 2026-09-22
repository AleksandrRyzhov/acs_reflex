import { Group, Title } from '@mantine/core';
import type { ReactNode } from 'react';

export interface PageHeaderProps {
  title: string;
  actions?: ReactNode;
}

/** Заголовок экрана справочника с кнопками действий справа (шаг 45). */
export function PageHeader({ title, actions }: PageHeaderProps) {
  return (
    <Group justify="space-between">
      <Title order={2}>{title}</Title>
      {actions}
    </Group>
  );
}
