import { ActionIcon, Button, Group, Loader, Popover, Portal, Stack, Text, ThemeIcon, Transition } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { IconArrowBackUp, IconArrowsMove, IconCheck, IconInfoCircle } from '../icons';

export interface RestructureBarProps {
  opened: boolean;
  changes: number;
  stale: boolean;
  saving: boolean;
  progress: number;
  onUndo: () => void;
  onCancel: () => void;
  onSave: () => void;
  onRestart: () => void;
}

/**
 * Плавающая панель режима массового редактирования подразделений.
 *
 * Прибита к низу окна (`position: fixed`), а не вставлена над деревом:
 *  - вход в режим ничего не сдвигает на странице;
 *  - кнопки видны при любой прокрутке длинного дерева.
 */
export function RestructureBar({
  opened,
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
    <Portal>
      <Transition mounted={opened} transition="slide-up" duration={180} timingFunction="ease">
        {(style) => (
          <div className="rx-floating-bar-dock" style={style}>
            <div
              className="rx-floating-bar"
              data-stale={stale || undefined}
              role="region"
              aria-label={T.restructureTitle}
            >
              <Group gap="sm" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                <ThemeIcon variant="light" color={stale ? 'orange' : 'brand'} size={36} radius="md">
                  <IconArrowsMove size={18} />
                </ThemeIcon>
                <div style={{ minWidth: 0 }}>
                  <Text fw={600} size="sm" truncate>
                    {stale ? T.restructureStaleTitle : T.restructureTitle}
                  </Text>
                  <Text size="xs" c={stale ? 'orange' : 'dimmed'} aria-live="polite" truncate>
                    {stale ? T.restructureStaleShort : T.restructureChanges(changes)}
                  </Text>
                </div>
                <Popover width={340} position="top" withArrow>
                  <Popover.Target>
                    <ActionIcon aria-label={T.restructureHelp} title={T.restructureHelp}>
                      <IconInfoCircle size={18} />
                    </ActionIcon>
                  </Popover.Target>
                  <Popover.Dropdown>
                    <Stack gap="xs">
                      <Text size="sm">{stale ? T.restructureStale : T.restructureHint}</Text>
                      <Text size="xs" c="dimmed">
                        {T.restructureKeyboardHint}
                      </Text>
                    </Stack>
                  </Popover.Dropdown>
                </Popover>
              </Group>

              <Group gap="xs" wrap="nowrap" className="rx-floating-bar-actions">
                {stale ? (
                  <Button variant="default" onClick={onRestart}>
                    {T.restructureRestart}
                  </Button>
                ) : (
                  <ActionIcon
                    size="lg"
                    variant="default"
                    aria-label={T.restructureUndo}
                    title={T.restructureUndo}
                    disabled={changes === 0 || saving}
                    onClick={onUndo}
                  >
                    <IconArrowBackUp size={18} />
                  </ActionIcon>
                )}
                <Button variant="default" disabled={saving} onClick={onCancel}>
                  {UI_MESSAGES.common.cancel}
                </Button>
                <Button
                  className="rx-floating-bar-primary"
                  // Не loading: он прячет подпись, а здесь в ней ход сохранения «3 из 7».
                  leftSection={saving ? <Loader size={14} color="currentColor" /> : <IconCheck size={16} />}
                  disabled={changes === 0 || stale || saving}
                  onClick={onSave}
                >
                  {saving ? (
                    T.restructureSaving(progress, changes)
                  ) : (
                    <>
                      <span className="rx-label-wide">{T.restructureSave}</span>
                      <span className="rx-label-narrow">{T.restructureSaveShort}</span>
                    </>
                  )}
                </Button>
              </Group>
            </div>
          </div>
        )}
      </Transition>
    </Portal>
  );
}
