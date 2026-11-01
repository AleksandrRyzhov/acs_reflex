import { Alert, Group, Stack, Text } from '@mantine/core';
import { UI_MESSAGES, type DeviceAdoptionInspection, type DeviceItem, type DeviceStatus } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { devicesApi } from '../../api/devices';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { GatedButton } from '../common/GatedButton';

const T = UI_MESSAGES.devices;

/**
 * Принятие устройства (шаг 116): проверить, что на терминале, и принять —
 * с удалением всех, кого там записала не система.
 *
 * Проверка — действием оператора, а не при открытии страницы: это запрос к
 * терминалу. Принятие отправляет ровно то, что оператор видел (число людей и
 * серийный номер): если на терминале уже другое, сервер откажет, и проверку
 * нужно повторить — удалять то, чего оператор не видел, нельзя.
 */
export function DeviceAdoptionPanel({ device, status }: { device: DeviceItem; status: DeviceStatus | null }) {
  const queryClient = useQueryClient();
  const [inspection, setInspection] = useState<DeviceAdoptionInspection | null>(null);
  const [confirming, setConfirming] = useState(false);
  const online = status?.state === 'online';

  const inspect = useMutation({
    mutationFn: () => devicesApi.inspectForAdoption(device.id),
    onSuccess: setInspection,
  });

  const adopt = useMutation({
    mutationFn: (seen: DeviceAdoptionInspection) =>
      // Выбор «Оставить сотрудников системы» — в мастере добавления (шаг 226); здесь — очистка, как раньше.
      devicesApi.adopt(device.id, {
        mode: 'clear',
        expected: { persons: seen.persons, own: seen.own, ownElsewhere: seen.ownElsewhere, strangers: seen.strangers },
        serialNumber: seen.serialNumber,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(T.adopted);
      setConfirming(false);
      setInspection(null);
    },
    onError: (error) => {
      // Увиденное устарело (или отказ по другой причине) — проверять заново.
      setConfirming(false);
      setInspection(null);
      // Свой onError отключает общий показ ошибок в mutationCache — показываем сами.
      notify.error(error);
    },
  });

  return (
    <Alert color="blue" title={T.adoptionTitle}>
      <Stack gap="sm" align="flex-start">
        <Text size="sm">{T.adoptionText}</Text>
        {!online && (
          <Text size="sm" c="dimmed">
            {T.adoptionNeedsOnline}
          </Text>
        )}
        {inspection !== null && (
          <Text size="sm" fw={500}>
            {inspection.persons === 0 ? T.adoptionEmpty : T.adoptionStrangers(inspection.persons)}
          </Text>
        )}
        <Group gap="xs">
          <GatedButton
            permission="devices.manage"
            variant={inspection === null ? 'filled' : 'light'}
            disabled={!online}
            loading={inspect.isPending}
            onClick={() => {
              setInspection(null);
              inspect.mutate();
            }}
          >
            {T.inspectTerminal}
          </GatedButton>
          {inspection !== null && (
            <GatedButton permission="devices.manage" color="red" disabled={!online} onClick={() => setConfirming(true)}>
              {T.adopt}
            </GatedButton>
          )}
        </Group>
      </Stack>

      {inspection !== null && (
        <ConfirmModal
          opened={confirming}
          title={T.confirmAdoptTitle}
          message={T.confirmAdoptMessage(device.name, inspection.persons)}
          confirmLabel={T.adoptConfirmLabel(inspection.persons)}
          cancelLabel={UI_MESSAGES.common.cancel}
          loading={adopt.isPending}
          onConfirm={() => adopt.mutate(inspection)}
          onClose={() => setConfirming(false)}
        />
      )}
    </Alert>
  );
}
