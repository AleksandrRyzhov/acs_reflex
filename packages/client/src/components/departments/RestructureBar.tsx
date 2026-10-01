import { Alert, Button, Card, Group, Loader, Stack, Text, ThemeIcon } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { IconArrowBackUp, IconArrowsMove, IconCheck } from '../icons';

export interface RestructureBarProps {
  changes: number;
  stale: boolean;
  saving: boolean;
  progress: number;
  onUndo: () => void;
  onCancel: () => void;
  onSave: () => void;
  onRestart: () => void;
}

/** Панель режима массового редактирования подразделений — прилипает под шапкой. */
export function RestructureBar({
  changes,
  stale,
  saving,
  progress,
  onUndo,
  onCancel,
  onSave,
  onRestart,
}: RestructureBarProps) {
  const T = UI_MESSAGES.departments;

  return (
    <Stack gap="sm">
      <Card className="rx-restructure-bar" padding="sm">
        <Group justify="space-between" wrap="wrap" gap="sm">
          <Group gap="sm" wrap="nowrap">
            <ThemeIcon variant="light" size={36} radius="md">
              <IconArrowsMove size={18} />
            </ThemeIcon>
            <div>
              <Text fw={600} size="sm">
                {T.restructureTitle}
              </Text>
              <Text size="xs" c="dimmed" aria-live="polite">
                {T.restructureChanges(changes)}
              </Text>
            </div>
          </Group>

          <Group gap="xs" wrap="wrap">
            <Button
              variant="subtle"
              color="gray"
              leftSection={<IconArrowBackUp size={16} />}
              disabled={changes === 0 || saving}
              onClick={onUndo}
            >
              {T.restructureUndo}
            </Button>
            <Button variant="default" disabled={saving} onClick={onCancel}>
              {UI_MESSAGES.common.cancel}
            </Button>
            <Button
              // Не loading: он прячет подпись, а здесь в ней ход сохранения «3 из 7».
              leftSection={saving ? <Loader size={14} color="currentColor" /> : <IconCheck size={16} />}
              disabled={changes === 0 || stale || saving}
              onClick={onSave}
            >
              {saving ? T.restructureSaving(progress, changes) : T.restructureSave}
            </Button>
          </Group>
        </Group>
      </Card>

      {stale ? (
        <Alert color="orange" title={T.restructureStaleTitle}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{T.restructureStale}</Text>
            <Button size="xs" variant="default" onClick={onRestart}>
              {T.restructureRestart}
            </Button>
          </Stack>
        </Alert>
      ) : (
        <Text size="sm" c="dimmed">
          {T.restructureHint}
        </Text>
      )}
    </Stack>
  );
}
