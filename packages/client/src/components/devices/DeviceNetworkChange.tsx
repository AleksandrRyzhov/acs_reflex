import { Alert, Button, Center, Group, Loader, Modal, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  changeDeviceNetworkSchema,
  type ChangeDeviceNetworkDto,
  type DeviceItem,
  type DeviceNetworkChangeStatus,
  type DeviceNetworkView,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { devicesApi } from '../../api/devices';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { GatedButton } from '../common/GatedButton';
import { DeviceFields } from './DeviceFields';

const T = UI_MESSAGES.devices;

/** Итог смены адреса виден на странице, пока свежий: потом это история, она — в журнале. */
const OUTCOME_SHOWN_MS = 15 * 60_000;

/**
 * Смена IP-адреса терминала (шаг 123): кнопка в блоке «Подключение» и диалог.
 *
 * Сервер принимает адрес, отправляет его терминалу и отвечает сразу, а
 * проверку, что терминал отвечает по новому адресу, ведёт в фоне — до
 * нескольких минут. Ход и итог — в статусе устройства (`network`),
 * обновляются по транзитному device.statusChanged: диалог можно закрыть.
 */
export function DeviceNetworkChangeButton({
  device,
  online,
  running,
  size = 'compact-sm',
}: {
  device: DeviceItem;
  online: boolean;
  running: boolean;
  /** Рядом с полем адреса — размер поля (`sm`), в шапке блока — компактная. */
  size?: 'compact-sm' | 'sm';
}) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <GatedButton
        permission="devices.manage"
        variant="default"
        size={size}
        disabled={!online || running}
        onClick={() => setOpened(true)}
      >
        {T.networkChange}
      </GatedButton>
      <Modal opened={opened} onClose={() => setOpened(false)} title={T.networkChangeTitle(device.name)}>
        {opened && <NetworkChangeForm device={device} onStarted={() => setOpened(false)} />}
      </Modal>
    </>
  );
}

/** Ход и итог последней смены адреса; `null` — показывать нечего. */
export function DeviceNetworkChangeStatusAlert({ change }: { change: DeviceNetworkChangeStatus | null }) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (change === null || dismissed === change.startedAt) return null;

  if (change.finishedAt === null) {
    // Не закончена — значит, одно из трёх промежуточных состояний.
    const state = change.state as keyof typeof T.networkStates;
    return (
      <Alert color="blue" icon={<Loader size="xs" />} title={T.networkInProgress(change.oldHost, change.newHost)}>
        {T.networkStates[state]}
      </Alert>
    );
  }
  if (Date.now() - Date.parse(change.finishedAt) > OUTCOME_SHOWN_MS) return null;

  const close = { withCloseButton: true, onClose: () => setDismissed(change.startedAt) };
  return change.state === 'done' ? (
    <Alert color="green" {...close}>
      {T.networkDone(change.oldHost, change.newHost)}
    </Alert>
  ) : (
    // Причина и что делать — готовым текстом с сервера.
    <Alert color="red" title={T.networkFailedTitle} {...close}>
      {change.error?.message}
    </Alert>
  );
}

function NetworkChangeForm({ device, onStarted }: { device: DeviceItem; onStarted: () => void }) {
  const queryClient = useQueryClient();

  // Запрос к терминалу — только пока диалог открыт, без повторов и без кэша.
  const network = useQuery({
    queryKey: queryKeys.deviceNetwork(device.id),
    queryFn: () => devicesApi.inspectNetwork(device.id),
    retry: false,
    gcTime: 0,
  });

  const form = useForm<ChangeDeviceNetworkDto>({
    initialValues: { host: '' },
    validate: zodFormValidator(changeDeviceNetworkSchema),
  });

  const submit = useMutation({
    mutationFn: (dto: ChangeDeviceNetworkDto) => devicesApi.changeNetwork(device.id, dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.status(device.id) });
      notify.success(T.networkRequested);
      onStarted();
    },
    onError: (error) => {
      // Адрес занят, тот же, не IPv4 — у поля; отказ терминала — нотификацией.
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  return (
    <form onSubmit={form.onSubmit((values) => submit.mutate(values), revealFormErrors)}>
      <Stack gap="md">
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {T.networkCurrent}
          </Text>
          {network.isPending && (
            <Center py="sm">
              <Loader size="sm" />
            </Center>
          )}
          {network.isError && <Alert color="red">{network.error.message}</Alert>}
          {network.isSuccess && <CurrentNetwork view={network.data} />}
        </Stack>

        {network.data?.addressingType === 'dhcp' && <Alert color="yellow">{T.networkDhcpWarning}</Alert>}

        <TextInput
          label={T.networkNewHost}
          placeholder={T.hostPlaceholder}
          description={T.networkNewHostHint}
          inputWrapperOrder={['label', 'input', 'description', 'error']}
          data-autofocus
          {...form.getInputProps('host')}
        />

        <Group justify="flex-end">
          <Button type="submit" loading={submit.isPending}>
            {T.networkSubmit}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

function CurrentNetwork({ view }: { view: DeviceNetworkView }) {
  const addressing =
    view.addressingType === 'static'
      ? T.networkAddressingStatic
      : view.addressingType === 'dhcp'
        ? T.networkAddressingDhcp
        : view.addressingType;
  return (
    <DeviceFields
      rows={[
        [T.address, view.ipAddress],
        [T.networkSubnetMask, view.subnetMask],
        [T.networkGateway, view.gateway],
        [T.networkAddressing, addressing],
      ]}
    />
  );
}
