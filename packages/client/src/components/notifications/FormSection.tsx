import { Group, Stack, Text, ThemeIcon } from '@mantine/core';
import type { ReactNode } from 'react';

/** Раздел формы в шторке: иконка и заголовок, поля под ними (как в форме сотрудника; шаги 165, 167). */
export function FormSection({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Stack gap="sm" className="rx-form-section">
      <Group gap={8} wrap="nowrap">
        <ThemeIcon variant="light" color="brand" size={26} radius="md">
          {icon}
        </ThemeIcon>
        <Text fw={600} size="sm">
          {title}
        </Text>
      </Group>
      {children}
    </Stack>
  );
}
