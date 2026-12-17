import { Alert, Button, Skeleton, Stack } from '@mantine/core';
import { UI_MESSAGES, type DeviceAdoptionMode, type DeviceItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type Dispatch } from 'react';
import { ApiError } from '../../../api/client';
import { devicesApi } from '../../../api/devices';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { ConfirmModal } from '../../common/ConfirmModal';
import { AdoptionChoice, shownAdoptionMode } from '../AdoptionChoice';
import type { WizardAction } from './wizard-state';
import { WizardFooter } from './WizardFooter';

const D = UI_MESSAGES.devices;
const A = D.adoption;

/**
 * Шаг «Принять» (шаг 226): проверка сразу при входе, сводка и выбор.
 * `device.adoptionStale` не сбрасывает выбор — только просит проверить заново.
 */
export function AdoptStep({
  device,
  dispatch,
  onDone,
  onLater,
}: {
  device: DeviceItem;
  dispatch: Dispatch<WizardAction>;
  /** Устройство принято: закрыть мастер и открыть страницу. */
  onDone: (device: DeviceItem) => void;
  /** «Принять позже»: закрыть мастер и открыть страницу, не принимая. */
  onLater: (device: DeviceItem) => void;
}) {
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<DeviceAdoptionMode>('keepOwn');
  const [confirming, setConfirming] = useState(false);
  // Момент проверки, на которую сервер ответил «уже не то»: новая проверка его снимает.
  const [staleAt, setStaleAt] = useState<number | null>(null);
  const [staleMessage, setStaleMessage] = useState<string | null>(null);

  const status = useQuery({
    queryKey: queryKeys.devices.status(device.id),
    queryFn: () => devicesApi.status(device.id),
  });
  const online = status.data?.state === 'online';
  const inspection = useQuery({
    queryKey: queryKeys.deviceAdoptionInspection(device.id),
    queryFn: () => devicesApi.inspectForAdoption(device.id),
    enabled: online,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
  });

  const adopt = useMutation({
    mutationFn: () => {
      const seen = inspection.data!;
      return devicesApi.adopt(device.id, {
        mode: shownAdoptionMode(chosen, seen.own),
        expected: { persons: seen.persons, own: seen.own, ownElsewhere: seen.ownElsewhere, strangers: seen.strangers },
        serialNumber: seen.serialNumber,
      });
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(D.adopted);
      onDone(saved);
    },
    onError: (error) => {
      setConfirming(false);
      if (error instanceof ApiError && error.code === 'device.adoptionStale') {
        setStaleMessage(error.message);
        setStaleAt(inspection.dataUpdatedAt);
        return;
      }
      notify.error(error);
    },
  });

  const seen = inspection.data;
  const staleVisible = staleMessage !== null && (staleAt === null || inspection.dataUpdatedAt <= staleAt);
  const mode = seen ? shownAdoptionMode(chosen, seen.own) : 'clear';
  const destructive = seen !== undefined && mode === 'clear' && seen.persons > 0;

  const recheck = () => {
    void status.refetch();
    void inspection.refetch();
  };

  const accept = () => {
    if (destructive) setConfirming(true);
    else adopt.mutate();
  };

  const footer = (
    <WizardFooter onBack={() => dispatch({ type: 'backToDoor' })} backDisabled={adopt.isPending}>
      <Stack gap={4} align="flex-end">
        {seen && (
          <Button color={destructive ? 'red' : undefined} loading={adopt.isPending} disabled={staleVisible} onClick={accept}>
            {A.accept}
          </Button>
        )}
        <Button variant="subtle" disabled={adopt.isPending} onClick={() => onLater(device)}>
          {A.acceptLater}
        </Button>
      </Stack>
    </WizardFooter>
  );

  if (!seen) {
    const failure = inspection.error ?? status.error;
    const state = status.data?.state;
    const waitingPush = state === 'connecting' || state === 'unconfigured';
    const offline =
      status.data && state !== 'online' && !waitingPush ? (status.data.error?.message ?? D.states[status.data.state]) : null;
    if (failure || offline) {
      return (
        <>
          <Alert color="red" title={failure?.message ?? offline}>
            <Button variant="light" loading={inspection.isFetching || status.isFetching} onClick={recheck}>
              {A.recheck}
            </Button>
          </Alert>
          {footer}
        </>
      );
    }
    // ZKTeco Push и любая долгая «connecting»: не крутим скелетон бесконечно.
    if (waitingPush || (status.isSuccess && !online)) {
      return (
        <>
          <Alert color="blue" title={A.waitingPush}>
            <Button variant="light" loading={inspection.isFetching || status.isFetching} onClick={recheck}>
              {A.recheck}
            </Button>
          </Alert>
          {footer}
        </>
      );
    }
    return (
      <>
        <Stack gap="sm">
          <Skeleton height={18} width="40%" />
          <Skeleton height={72} radius="md" />
          <Skeleton height={88} radius="md" />
        </Stack>
        {footer}
      </>
    );
  }

  return (
    <>
      <Stack gap="md">
        {(staleVisible || inspection.isError) && (
          <Alert color="orange" title={inspection.isError ? inspection.error.message : staleMessage}>
            <Button variant="light" loading={inspection.isFetching} onClick={recheck}>
              {A.recheck}
            </Button>
          </Alert>
        )}
        <AdoptionChoice inspection={seen} mode={chosen} onMode={setChosen} />
      </Stack>
      {footer}
      <ConfirmModal
        opened={confirming}
        title={D.confirmAdoptTitle}
        message={D.confirmAdoptMessage(device.name, seen.persons)}
        confirmLabel={D.adoptConfirmLabel(seen.persons)}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={adopt.isPending}
        onConfirm={() => adopt.mutate()}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}
