import { Group, Paper, Stack, Title } from '@mantine/core';
import type { ReactNode } from 'react';

export interface SectionCardProps {
  title: string;
  /** Иконка из components/icons.tsx, size 16. */
  icon?: ReactNode;
  /** Справа в шапке: счётчик, статус или ссылка. */
  aside?: ReactNode;
  children: ReactNode;
}

/**
 * Блок карточки объекта (сотрудник, устройство): поверхность с шапкой
 * «иконка — заголовок — справа статус». Все блоки одной карточки собираются
 * из него — тогда они выглядят одинаково (docs/ui/DESIGN.md, «Карточка объекта»).
 */
export function SectionCard({ title, icon, aside, children }: SectionCardProps) {
  return (
    <Paper withBorder p="md" className="rx-section-card">
      <Stack gap="sm">
        {/* wrap: на узком экране статус или ссылка уходят под заголовок, а не обрезают его до «Состояние…». */}
        <Group justify="space-between" gap="xs" mih={28}>
          <Group gap={10} wrap="nowrap" style={{ minWidth: 0 }}>
            {/* Иконка — без плашки: плашка на каждом блоке плюс плашки разделов внутри давали «суп из иконок». */}
            {icon && <span className="rx-section-icon">{icon}</span>}
            <Title order={4} lineClamp={1}>
              {title}
            </Title>
          </Group>
          {aside}
        </Group>
        {children}
      </Stack>
    </Paper>
  );
}
