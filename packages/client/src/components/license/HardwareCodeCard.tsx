import { Badge, Button, Card, Code, CopyButton, Group, Stack, Text } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';

export interface HardwareCodeCardProps {
  /** Готовая строка кода оборудования (`ActivationStatus.hwid.display`). */
  code: string;
  /** Подпись шага («Шаг 1») — на странице активации; в окне замены ключа не нужна. */
  step?: string;
}

/**
 * Код оборудования с кнопкой копирования — его отправляют поставщику, чтобы
 * получить ключ. Один и тот же блок на активации и при замене ключа.
 */
export function HardwareCodeCard({ code, step }: HardwareCodeCardProps) {
  return (
    <Card padding="md" bg="var(--rx-surface-muted)" shadow="none">
      <Stack gap="xs">
        <Group gap="xs">
          {step && (
            <Badge size="sm" variant="filled">
              {step}
            </Badge>
          )}
          <Text fw={500} size="sm">
            {UI_MESSAGES.activation.hwidTitle}
          </Text>
        </Group>
        <Text size="sm" c="dimmed">
          {UI_MESSAGES.activation.hwidHint}
        </Text>
        <Group gap="xs" align="flex-start" wrap="nowrap">
          <Code block style={{ flex: 1, wordBreak: 'break-all' }}>
            {code}
          </Code>
          <CopyButton value={code}>
            {({ copied, copy }) => (
              <Button variant="light" size="xs" onClick={copy}>
                {copied ? UI_MESSAGES.activation.copied : UI_MESSAGES.activation.copy}
              </Button>
            )}
          </CopyButton>
        </Group>
      </Stack>
    </Card>
  );
}
