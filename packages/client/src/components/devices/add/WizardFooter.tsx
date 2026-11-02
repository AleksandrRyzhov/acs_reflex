import { Button, Group } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import type { ReactNode } from 'react';

/** Низ окна мастера: слева «Назад», справа одна `filled` — действие шага. */
export function WizardFooter({
  onBack,
  backDisabled = false,
  backLoading = false,
  children,
}: {
  onBack: () => void;
  backDisabled?: boolean;
  backLoading?: boolean;
  children?: ReactNode;
}) {
  return (
    <Group justify="space-between" gap="sm" mt="lg">
      <Button variant="default" onClick={onBack} disabled={backDisabled} loading={backLoading}>
        {UI_MESSAGES.devices.add.back}
      </Button>
      {children}
    </Group>
  );
}
