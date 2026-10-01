import { Alert, Button, Center, Code, Group, Loader, Modal, Paper, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import {
  UI_MESSAGES,
  formatClockMoment,
  formatClockSkew,
  formatUtcOffsetLabel,
  type DeviceClockStatus,
  type DeviceItem,
  type DeviceStatus,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute, useNavigate, useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { ApiError } from '../api/client';
import { devicesApi } from '../api/devices';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { RecentAccessEvents } from '../components/access-events/RecentAccessEvents';
import { NoAccess } from '../components/common/NoAccess';
import { DeviceAdoptionPanel } from '../components/devices/DeviceAdoptionPanel';
import { DeviceConnectionForm } from '../components/devices/DeviceConnectionForm';
import { DeviceControlPanel } from '../components/devices/DeviceControlPanel';
import { DeviceFields } from '../components/devices/DeviceFields';
import { DeviceNetworkChangeButton, DeviceNetworkChangeStatusAlert } from '../components/devices/DeviceNetworkChange';
import { DeviceSettingsPanel } from '../components/devices/DeviceSettingsPanel';
import { DeviceProbePanel } from '../components/devices/DeviceProbePanel';
import { DeviceStatusBadge } from '../components/devices/DeviceStatusBadge';
import { DeviceSyncPanel } from '../components/devices/DeviceSyncPanel';
import { formatAddress } from '../components/devices/format-address';
import { useDeviceProbe } from '../components/devices/useDeviceProbe';
import { PermissionGate } from '../components/PermissionGate';
import { formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { BackButton } from '../components/common/BackButton';
import { rootRoute } from './root';

/**
 * Страница устройства (шаг 96): состояние связи и его причина, что терминал
 * сообщил о себе, подключение; включить / выключить, подтвердить замену;
 * принять устройство (шаг 116);
 * часы терминала (шаг 97); последние проходы (шаг 105); синхронизация (шаг 118);
 * дверь и перезагрузка (шаг 120); параметры и направление (шаг 122); смена IP (шаг 123).
 *
 * Состояние — отдельным запросом: оно живёт в памяти сервера и обновляется
 * по транзитному device.statusChanged (шаг 95), а строка устройства — по
 * событиям журнала. Оба ключа под ['devices', …], SSE инвалидирует их вместе.
 */
function DevicePage() {
  const { deviceId } = useParams({ from: '/devices/$deviceId' });
  const navigate = useNavigate();

  const device = useQuery({
    queryKey: queryKeys.devices.detail(deviceId),
    queryFn: () => devicesApi.get(deviceId),
  });
  const status = useQuery({
    queryKey: queryKeys.devices.status(deviceId),
    queryFn: () => devicesApi.status(deviceId),
    enabled: device.isSuccess,
  });

  // 404 — устройства нет (в том числе удалили, пока страница была открыта: SSE device.deleted).
  const notFound = device.isError && device.error instanceof ApiError && device.error.status === 404;

  return (
    <Stack gap="md">
      <BackButton onClick={() => void navigate({ to: '/devices' })}>{UI_MESSAGES.devices.backToList}</BackButton>

      {device.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {notFound && <Alert color="yellow" title={UI_MESSAGES.devices.notFound} />}

      {device.isError && !notFound && (
        <Alert color="red" title={device.error.message}>
          <Button variant="light" onClick={() => device.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {device.isSuccess && <DeviceDetails device={device.data} status={status.data ?? null} />}
    </Stack>
  );
}

function DeviceDetails({ device, status }: { device: DeviceItem; status: DeviceStatus | null }) {
  const queryClient = useQueryClient();
  const [confirmingDisable, setConfirmingDisable] = useState(false);
  const [confirmingReplacement, setConfirmingReplacement] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [probing, setProbing] = useState(false);
  const probe = useDeviceProbe();

  // Как в списке: проверка — только действием оператора, каждая попытка с
  // неверным паролем приближает блокировку адреса сервера на терминале.
  const startProbe = () => {
    setProbing(true);
    probe.reset();
    probe.mutate({ deviceId: device.id });
  };

  const setEnabled = useMutation({
    mutationFn: (enabled: boolean) => devicesApi.setEnabled(device.id, { enabled }),
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(saved.enabled ? UI_MESSAGES.devices.enabledNotice : UI_MESSAGES.devices.disabledNotice);
      setConfirmingDisable(false);
    },
  });

  const confirmReplacement = useMutation({
    mutationFn: () => devicesApi.confirmReplacement(device.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(UI_MESSAGES.devices.replacementConfirmed);
      setConfirmingReplacement(false);
    },
  });

  return (
    <>
      <Group justify="space-between" align="flex-start">
        <Group gap="sm">
          <Title order={2}>{device.name}</Title>
          {status && <DeviceStatusBadge status={status} />}
        </Group>
        <Group gap="xs">
          <GatedButton permission="devices.manage" variant="default" onClick={() => setConnecting(true)}>
            {UI_MESSAGES.devices.connect}
          </GatedButton>
          <GatedButton
            permission="devices.manage"
            variant="default"
            disabled={!device.configured || !device.enabled}
            onClick={startProbe}
          >
            {UI_MESSAGES.devices.probe}
          </GatedButton>
          {device.enabled ? (
            <GatedButton permission="devices.manage" variant="light" color="red" onClick={() => setConfirmingDisable(true)}>
              {UI_MESSAGES.devices.disable}
            </GatedButton>
          ) : (
            <GatedButton
              permission="devices.manage"
              loading={setEnabled.isPending}
              onClick={() => setEnabled.mutate(true)}
            >
              {UI_MESSAGES.devices.enable}
            </GatedButton>
          )}
        </Group>
      </Group>

      {device.adoptionState === 'replaced' && (
        <Alert color="red" title={UI_MESSAGES.devices.replacementTitle}>
          <Stack gap="sm" align="flex-start">
            <Text size="sm">{UI_MESSAGES.devices.replacementText}</Text>
            <GatedButton permission="devices.manage" color="red" onClick={() => setConfirmingReplacement(true)}>
              {UI_MESSAGES.devices.confirmReplacement}
            </GatedButton>
          </Stack>
        </Alert>
      )}

      {/* Выключенное или ненастроенное устройство принять нельзя — сначала связь. */}
      {device.adoptionState === 'new' && device.configured && device.enabled && (
        <DeviceAdoptionPanel device={device} status={status} />
      )}

      {!device.enabled && <Alert color="gray">{UI_MESSAGES.devices.disabledHint}</Alert>}

      {/* Причина состояния — готовым текстом с сервера. Карантин уже объяснён выше. */}
      {status?.error && device.adoptionState !== 'replaced' && (
        <Alert color={status.state === 'offline' ? 'orange' : 'red'}>{status.error.message}</Alert>
      )}

      <DeviceNetworkChangeStatusAlert change={status?.network ?? null} />

      {status?.countsChanged && <Alert color="yellow">{UI_MESSAGES.devices.countsChanged}</Alert>}

      <SimpleGrid cols={{ base: 1, md: 2, xl: 4 }}>
        <Section title={UI_MESSAGES.devices.statusTitle}>
          <DeviceFields
            rows={[
              [UI_MESSAGES.devices.statusSince, status && formatMoment(status.since)],
              [UI_MESSAGES.devices.nextAttempt, status?.nextAttemptAt ? formatDateTime(status.nextAttemptAt) : null],
              [UI_MESSAGES.devices.lastSeen, status && formatMoment(status.lastSeenAt)],
            ]}
          />
          {status?.counts && (
            <>
              <Text size="sm" fw={500}>
                {UI_MESSAGES.devices.countsTitle}
              </Text>
              <DeviceFields
                rows={[
                  [UI_MESSAGES.devices.countPersons, formatCount(status.counts.persons)],
                  [UI_MESSAGES.devices.countCards, formatCount(status.counts.cards)],
                  [UI_MESSAGES.devices.countFaces, formatCount(status.counts.faces)],
                ]}
              />
            </>
          )}
        </Section>

        <Section title={UI_MESSAGES.devices.identityTitle}>
          <DeviceFields
            rows={[
              [UI_MESSAGES.devices.model, device.model],
              [UI_MESSAGES.devices.serialNumber, device.serialNumber],
              [UI_MESSAGES.devices.macAddress, device.macAddress],
              [UI_MESSAGES.devices.firmwareVersion, device.firmwareVersion],
            ]}
          />
          {device.certificateFingerprint !== null && (
            <Stack gap={4}>
              <Text size="sm" c="dimmed">
                {UI_MESSAGES.devices.certificateFingerprint}
              </Text>
              <Code block style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                {device.certificateFingerprint}
              </Code>
            </Stack>
          )}
        </Section>

        <Section title={UI_MESSAGES.devices.clockTitle}>
          <DeviceClockFields clock={status?.clock ?? null} />
        </Section>

        <Section title={UI_MESSAGES.devices.columnConnection}>
          <DeviceFields
            rows={[
              [UI_MESSAGES.devices.address, device.host === null ? null : formatAddress(device)],
              [
                UI_MESSAGES.devices.scheme,
                device.scheme === 'https' ? UI_MESSAGES.devices.schemeHttps : UI_MESSAGES.devices.schemeHttp,
              ],
              [UI_MESSAGES.devices.login, device.login],
            ]}
          />
          {/* Смена IP (шаг 123) — на связи и не в карантине: адрес отправляется терминалу. */}
          {device.configured && device.adoptionState !== 'replaced' && (
            <Group>
              <DeviceNetworkChangeButton
                device={device}
                online={status?.state === 'online'}
                running={status?.network != null && status.network.finishedAt === null}
              />
            </Group>
          )}
        </Section>
      </SimpleGrid>

      {/* Дверь и перезагрузка (шаг 120) — и у непринятого: команда не несёт ничьих данных. */}
      {device.configured && device.enabled && <DeviceControlPanel device={device} status={status} />}

      {/* Параметры (шаг 122) — у любого устройства: сохраняются и без связи, терминал догонит. */}
      <DeviceSettingsPanel device={device} />

      {/* Синхронизация — только принятого: непринятому система ничего не записывает (шаг 116). */}
      {device.adoptionState === 'adopted' && <DeviceSyncPanel device={device} status={status} />}

      {/* Шаг 105: страница открыта под devices.view, проходы — под своим правом. */}
      <PermissionGate permission="accessEvents.view">
        <RecentAccessEvents subject={{ deviceId: device.id }} />
      </PermissionGate>

      <Modal opened={connecting} onClose={() => setConnecting(false)} title={UI_MESSAGES.devices.connectionTitle(device.name)}>
        {connecting && (
          <DeviceConnectionForm
            device={device}
            onSaved={() => {
              setConnecting(false);
              // Как в списке: новый адрес и пароль проверяются сразу (ADR-0012).
              if (device.enabled) startProbe();
            }}
          />
        )}
      </Modal>

      <Modal opened={probing} onClose={() => setProbing(false)} title={UI_MESSAGES.devices.probeTitle(device.name)} size="lg">
        {probing && <DeviceProbePanel deviceId={device.id} probe={probe} />}
      </Modal>

      <ConfirmModal
        opened={confirmingDisable}
        title={UI_MESSAGES.devices.confirmDisableTitle}
        message={UI_MESSAGES.devices.confirmDisableMessage(device.name, status?.counts?.persons ?? null)}
        confirmLabel={UI_MESSAGES.devices.disable}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={setEnabled.isPending}
        onConfirm={() => setEnabled.mutate(false)}
        onClose={() => setConfirmingDisable(false)}
      />

      <ConfirmModal
        opened={confirmingReplacement}
        title={UI_MESSAGES.devices.confirmReplacementTitle}
        message={UI_MESSAGES.devices.confirmReplacementMessage(device.name)}
        confirmLabel={UI_MESSAGES.devices.confirmReplacement}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={confirmReplacement.isPending}
        onConfirm={() => confirmReplacement.mutate()}
        onClose={() => setConfirmingReplacement(false)}
      />
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={4}>{title}</Title>
        {children}
      </Stack>
    </Paper>
  );
}

/**
 * Часы терминала (шаг 97): проверяются при подключении и раз в час, живут в
 * памяти сервера. Время терминала — в его собственном поясе: так его видно на
 * экране терминала и в его журнале.
 */
function DeviceClockFields({ clock }: { clock: DeviceClockStatus | null }) {
  if (clock === null) {
    return (
      <Text size="sm" c="dimmed">
        {UI_MESSAGES.devices.clockNotChecked}
      </Text>
    );
  }
  const deviceTime =
    clock.deviceTime === null
      ? null
      : clock.utcOffsetMinutes === null
        ? formatDateTime(clock.deviceTime)
        : formatClockMoment(Date.parse(clock.deviceTime), clock.utcOffsetMinutes);
  const mode =
    clock.timeMode === 'manual'
      ? UI_MESSAGES.devices.clockModeManual
      : clock.timeMode === 'NTP'
        ? UI_MESSAGES.devices.clockModeNtp
        : clock.timeMode;
  return (
    <>
      <DeviceFields
        rows={[
          [UI_MESSAGES.devices.clockOutcome, UI_MESSAGES.devices.clockOutcomes[clock.outcome]],
          [UI_MESSAGES.devices.clockDeviceTime, deviceTime],
          [UI_MESSAGES.devices.clockSkew, clock.skewMs === null ? null : formatClockSkew(clock.skewMs)],
          [UI_MESSAGES.devices.clockMode, mode],
          [
            UI_MESSAGES.devices.clockZone,
            clock.utcOffsetMinutes === null ? null : formatUtcOffsetLabel(clock.utcOffsetMinutes),
          ],
          [UI_MESSAGES.devices.clockCheckedAt, formatDateTime(clock.checkedAt)],
          [UI_MESSAGES.devices.clockCorrectedAt, formatMoment(clock.correctedAt)],
        ]}
      />
      {/* Причина — готовым текстом с сервера. */}
      {clock.error && <Alert color="orange">{clock.error.message}</Alert>}
    </>
  );
}

/** Момент из памяти сервера; `null` — сервер не отслеживал его с запуска. */
function formatMoment(iso: string | null): string {
  return iso === null ? UI_MESSAGES.devices.notTracked : formatDateTime(iso);
}

function formatCount(value: number | null): string {
  return value === null ? UI_MESSAGES.devices.capacityUnknown : String(value);
}

export const deviceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/devices/$deviceId',
  component: () => (
    <PermissionGate permission="devices.view" fallback={<NoAccess />}>
      <DevicePage />
    </PermissionGate>
  ),
});
