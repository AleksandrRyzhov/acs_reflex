import { Alert, Group, Stack, Text } from '@mantine/core';
import { UI_MESSAGES, type DeviceAdoptionInspection, type DeviceAdoptionMode, type DeviceItem, type DeviceStatus } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from '../../api/client';
import { devicesApi } from '../../api/devices';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { GatedButton } from '../common/GatedButton';
import { AdoptionChoice, shownAdoptionMode } from './AdoptionChoice';

const T = UI_MESSAGES.devices;
const A = T.adoption;

/**
 * Принятие устройства (шаги 116, 226): проверить, что на терминале, и принять —
 * оставить сотрудников системы или очистить терминал. Сводка и выбор — те же,
 * что в мастере добавления.
 *
 * Проверка — действием оператора, а не при открытии страницы: это запрос к
 * терминалу. Принятие отправляет ровно то, что оператор видел. Если на терминале
 * уже другое (`device.adoptionStale`), выбор не сбрасывается — проверку повторяют.
 */
export function DeviceAdoptionPanel({ device, status }: { device: DeviceItem; status: DeviceStatus | null }) {
  const queryClient = useQueryClient();
  const [inspection, setInspection] = useState<DeviceAdoptionInspection | null>(null);
  const [chosen, setChosen] = useState<DeviceAdoptionMode>('keepOwn');
  const [confirming, setConfirming] = useState(false);
  const [stale, setStale] = useState<string | null>(null);
  const online = status?.state === 'online';
  const mode = inspection ? shownAdoptionMode(chosen, inspection.own) : 'clear';
  const destructive = inspection !== null && mode === 'clear' && inspection.persons > 0;

  const inspect = useMutation({
    mutationFn: () => devicesApi.inspectForAdoption(device.id),
    onSuccess: (seen) => {
      setInspection(seen);
      setStale(null);
    },
  });

  const adopt = useMutation({
    mutationFn: (seen: DeviceAdoptionInspection) =>
      devicesApi.adopt(device.id, {
        mode: shownAdoptionMode(chosen, seen.own),
        expected: { persons: seen.persons, own: seen.own, ownElsewhere: seen.ownElsewhere, strangers: seen.strangers },
        serialNumber: seen.serialNumber,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(T.adopted);
      setConfirming(false);
      setInspection(null);
      setStale(null);
    },
    onError: (error) => {
      setConfirming(false);
      if (error instanceof ApiError && error.code === 'device.adoptionStale') {
        setStale(error.message);
        return;
      }
      // Увиденное устарело по другой причине — проверять заново.
      setInspection(null);
      notify.error(error);
    },
  });

  const accept = () => {
    if (!inspection) return;
    if (destructive) setConfirming(true);
    else adopt.mutate(inspection);
  };

  return (
    <Alert color="blue" title={T.adoptionTitle}>
      <Stack gap="sm" align="flex-start">
        <Text size="sm">{T.adoptionText}</Text>
        {!online && (
          <Text size="sm" c="dimmed">
            {T.adoptionNeedsOnline}
          </Text>
        )}
        {stale !== null && (
          <Alert color="orange" title={stale}>
            <GatedButton
              permission="devices.manage"
              variant="light"
              disabled={!online}
              loading={inspect.isPending}
              onClick={() => inspect.mutate()}
            >
              {A.recheck}
            </GatedButton>
          </Alert>
        )}
        {inspection !== null && <AdoptionChoice inspection={inspection} mode={chosen} onMode={setChosen} />}
        <Group gap="xs">
          <GatedButton
            permission="devices.manage"
            variant={inspection === null ? 'filled' : 'light'}
            disabled={!online}
            loading={inspect.isPending}
            onClick={() => inspect.mutate()}
          >
            {T.inspectTerminal}
          </GatedButton>
          {inspection !== null && (
            <GatedButton
              permission="devices.manage"
              color={destructive ? 'red' : undefined}
              disabled={!online || stale !== null}
              loading={adopt.isPending}
              onClick={accept}
            >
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
