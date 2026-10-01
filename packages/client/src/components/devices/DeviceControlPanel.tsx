import { Group, Paper, Stack, Text, Title, Tooltip } from '@mantine/core';
import { DOOR_COMMANDS, UI_MESSAGES, type DeviceItem, type DeviceStatus, type DoorCommand } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { devicesApi } from '../../api/devices';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { GatedButton } from '../common/GatedButton';

const T = UI_MESSAGES.devices;

type HoldCommand = 'holdOpen' | 'holdClosed';

const isHold = (command: DoorCommand): command is HoldCommand => command === 'holdOpen' || command === 'holdClosed';

/**
 * Управление терминалом (шаг 120): дверь — открыть, держать открытой, держать
 * закрытой, обычный режим (право devices.control); перезагрузка (devices.manage).
 *
 * Только на связи: команда идёт на терминал сразу, и оператор ждёт его ответа —
 * сервер не повторяет её за спиной. Удержание двери меняет, кого она пускает,
 * до отмены — поэтому с подтверждением; «открыть» и «обычный режим» — сразу.
 * Текущий режим двери не показывается: терминал его здесь не сообщает.
 */
export function DeviceControlPanel({ device, status }: { device: DeviceItem; status: DeviceStatus | null }) {
  const queryClient = useQueryClient();
  const [confirmingHold, setConfirmingHold] = useState<HoldCommand | null>(null);
  const [confirmingReboot, setConfirmingReboot] = useState(false);
  const online = status?.state === 'online';

  const door = useMutation({
    mutationFn: (command: DoorCommand) => devicesApi.controlDoor(device.id, command),
    onSuccess: (_result, command) => {
      notify.success(T.doorCommandDone[command]);
      setConfirmingHold(null);
    },
  });

  const reboot = useMutation({
    mutationFn: () => devicesApi.reboot(device.id),
    onSuccess: () => {
      // Состояние связи сменится по транзитному device.statusChanged; здесь — сразу перечитать.
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.status(device.id) });
      notify.success(T.rebootRequested);
      setConfirmingReboot(false);
    },
  });

  const run = (command: DoorCommand) => (isHold(command) ? setConfirmingHold(command) : door.mutate(command));

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start">
          <Title order={4}>{T.controlTitle}</Title>
          <GatedButton
            permission="devices.manage"
            variant="light"
            color="red"
            disabled={!online}
            onClick={() => setConfirmingReboot(true)}
          >
            {T.reboot}
          </GatedButton>
        </Group>

        <Group gap="xs">
          {DOOR_COMMANDS.map((command) => (
            <Tooltip key={command} label={T.doorCommandHints[command]} multiline w={320}>
              <span>
                <GatedButton
                  permission="devices.control"
                  variant="default"
                  disabled={!online}
                  loading={door.isPending && door.variables === command && !isHold(command)}
                  onClick={() => run(command)}
                >
                  {T.doorCommands[command]}
                </GatedButton>
              </span>
            </Tooltip>
          ))}
        </Group>

        {!online && (
          <Text size="sm" c="dimmed">
            {T.controlNeedsOnline}
          </Text>
        )}
      </Stack>

      <ConfirmModal
        opened={confirmingHold !== null}
        title={confirmingHold === null ? '' : T.confirmDoorHoldTitle(confirmingHold)}
        message={confirmingHold === null ? '' : T.confirmDoorHoldMessage(confirmingHold, device.name)}
        confirmLabel={confirmingHold === null ? '' : T.doorCommands[confirmingHold]}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={door.isPending}
        onConfirm={() => confirmingHold !== null && door.mutate(confirmingHold)}
        onClose={() => setConfirmingHold(null)}
      />

      <ConfirmModal
        opened={confirmingReboot}
        title={T.confirmRebootTitle}
        message={T.confirmRebootMessage(device.name)}
        confirmLabel={T.reboot}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={reboot.isPending}
        onConfirm={() => reboot.mutate()}
        onClose={() => setConfirmingReboot(false)}
      />
    </Paper>
  );
}
