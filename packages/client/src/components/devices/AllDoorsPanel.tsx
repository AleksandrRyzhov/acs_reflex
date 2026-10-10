import { Alert, Button, Group, List, Stack, Text } from '@mantine/core';
import { UI_MESSAGES, type DoorsCommandResult } from '@reflex/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { devicesApi } from '../../api/devices';
import { notify } from '../../lib/notify';
import { ConfirmModal } from '../common/ConfirmModal';
import { SectionCard } from '../common/SectionCard';
import { IconAlertTriangle, IconDoor } from '../icons';

const T = UI_MESSAGES.devices;

type AllDoorsCommand = 'holdOpen' | 'holdClosed' | 'normal';

/**
 * Все двери разом (аудит 2026-10): пожар — держать открытыми, блокировка —
 * закрытыми, отбой — обычный режим. Каждая команда — с подтверждением: она
 * меняет, кого пускают все двери объекта. Двери, которые не выполнили
 * команду (не на связи, отказ терминала), перечисляются поимённо — к ним
 * идут ногами.
 */
export function AllDoorsPanel() {
  const [confirming, setConfirming] = useState<AllDoorsCommand | null>(null);
  const [failed, setFailed] = useState<DoorsCommandResult['results']>([]);

  const run = useMutation({
    mutationFn: (command: AllDoorsCommand) => devicesApi.controlAllDoors(command),
    onSuccess: ({ results }) => {
      setConfirming(null);
      const accepted = results.filter((result) => result.error === null).length;
      setFailed(results.filter((result) => result.error !== null));
      // Не все приняли — итог нейтральным уведомлением, а кто именно — списком в карточке.
      if (accepted === results.length) notify.success(T.allDoorsDone(accepted, results.length));
      else notify.info(T.allDoorsDone(accepted, results.length));
    },
  });

  return (
    <SectionCard title={T.allDoorsTitle} icon={<IconDoor size={16} />}>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {T.allDoorsDescription}
        </Text>
        <Group gap="xs">
          <Button color="red" onClick={() => setConfirming('holdOpen')}>
            {T.allDoorsCommands.holdOpen}
          </Button>
          <Button variant="default" onClick={() => setConfirming('holdClosed')}>
            {T.allDoorsCommands.holdClosed}
          </Button>
          <Button variant="default" onClick={() => setConfirming('normal')}>
            {T.allDoorsCommands.normal}
          </Button>
        </Group>
        {failed.length > 0 && (
          <Alert color="orange" icon={<IconAlertTriangle size={18} />} title={T.allDoorsFailedTitle}>
            <List size="sm" spacing={2}>
              {failed.map((result) => (
                <List.Item key={result.deviceId}>
                  {result.name}: {result.error?.message}
                </List.Item>
              ))}
            </List>
          </Alert>
        )}
      </Stack>
      <ConfirmModal
        opened={confirming !== null}
        title={confirming ? T.confirmAllDoorsTitle(confirming) : ''}
        message={confirming ? T.confirmAllDoorsMessage(confirming) : ''}
        confirmLabel={confirming ? T.allDoorsCommands[confirming] : ''}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={run.isPending}
        onConfirm={() => confirming && run.mutate(confirming)}
        onClose={() => setConfirming(null)}
      />
    </SectionCard>
  );
}
