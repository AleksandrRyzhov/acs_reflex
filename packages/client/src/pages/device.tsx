import { Alert, Anchor, Badge, Button, Center, Code, Group, Loader, Modal, Paper, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import {
  UI_MESSAGES,
  findCatalogModel,
  formatClockMoment,
  formatClockSkew,
  formatUtcOffsetLabel,
  type DeviceClockStatus,
  type DeviceItem,
  type DeviceStatus,
  type TerritoryRef,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { ApiError } from '../api/client';
import { devicesApi } from '../api/devices';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { RecentEvents } from '../components/journal/RecentEvents';
import { NoAccess } from '../components/common/NoAccess';
import { DeviceAdoptionPanel } from '../components/devices/DeviceAdoptionPanel';
import { DeviceFields } from '../components/devices/DeviceFields';
import { reportedModelLabel } from '../components/devices/DeviceModelSelect';
import { DeviceNetworkChangeStatusAlert } from '../components/devices/DeviceNetworkChange';
import { DeviceSettingsPanel } from '../components/devices/DeviceSettingsPanel';
import { DeviceProbePanel } from '../components/devices/DeviceProbePanel';
import { DeviceStatusBadge } from '../components/devices/DeviceStatusBadge';
import { DeviceSyncPanel } from '../components/devices/DeviceSyncPanel';
import { useDeviceProbe } from '../components/devices/useDeviceProbe';
import { PermissionGate } from '../components/PermissionGate';
import { DevicePlacementModal } from '../components/territories/DevicePlacementModal';
import { MovementBadge, placementMovement } from '../components/territories/MovementBadge';
import { useFeature } from '../hooks/useFeature';
import { usePermission } from '../hooks/usePermission';
import { formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { BackButton } from '../components/common/BackButton';
import { DeviceCopyButton } from '../components/devices/DeviceCopyForm';
import { SectionCard } from '../components/common/SectionCard';
import { DeviceCenterSelect } from '../components/intercom/CenterSelects';
import { IconDialpad, IconPhone, IconVideo } from '../components/icons';
import { IntercomModal } from '../components/intercom/IntercomModal';

/**
 * Страница устройства (шаг 96): состояние связи и его причина, что терминал
 * сообщил о себе; все настройки — одним блоком с одной формой (DeviceSettingsPanel); включить / выключить, подтвердить замену;
 * принять устройство (шаг 116);
 * часы терминала (шаг 97); последние проходы (шаг 105); синхронизация (шаг 118);
 * параметры и направление (шаг 122); смена IP (шаг 123); размещение двери по зонам (шаг 133). Дверь и перезагрузка (шаг 120) —
 * на «Виртуальном пульте» (pages/remote.tsx).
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
  const [confirmingCertificate, setConfirmingCertificate] = useState(false);
  const probe = useDeviceProbe({ onConnected: () => setConfirmingCertificate(false) });
  const catalogEntry = findCatalogModel(device.catalogModel);
  const intercom = useFeature('intercom');
  const catalogLabel = catalogEntry ? UI_MESSAGES.devices.catalogModelLabel(catalogEntry) : null;

  // Форму закрыли, не подтвердив сертификат, — подтверждается отсюда. Проверка
  // идёт только по кнопке: каждая попытка с неверным паролем приближает
  // блокировку адреса сервера на терминале.
  const certificatePending =
    status?.error?.code === 'device.certificateNotConfirmed' ||
    (status?.error?.code === 'device.certificateMismatch' && device.adoptionState === 'new');
  const startCertificateConfirmation = () => {
    setConfirmingCertificate(true);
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
          <DeviceCopyButton source={device} variant="default">
            {UI_MESSAGES.devices.copyDevice}
          </DeviceCopyButton>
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

      {/* Выключенное или ненастроенное устройство принять нельзя — сначала связь. Модель неизвестна
          выпуску (device.modelUnknown) — то же «не настроено», а не та модель — «не подходит»: связь не держится. */}
      {device.adoptionState === 'new' &&
        device.configured &&
        device.enabled &&
        status?.state !== 'unconfigured' &&
        status?.state !== 'unsupported' && (
        <DeviceAdoptionPanel device={device} status={status} />
      )}

      {!device.enabled && <Alert color="gray">{UI_MESSAGES.devices.disabledHint}</Alert>}

      {/* Причина состояния — готовым текстом с сервера. Карантин уже объяснён выше. */}
      {status?.error && device.adoptionState !== 'replaced' && (
        <Alert color={status.state === 'offline' ? 'orange' : 'red'}>
          <Stack gap="sm" align="flex-start">
            <Text size="sm">{status.error.message}</Text>
            {certificatePending && device.enabled && (
              <GatedButton permission="devices.manage" variant="default" onClick={startCertificateConfirmation}>
                {UI_MESSAGES.devices.confirmCertificate}
              </GatedButton>
            )}
          </Stack>
        </Alert>
      )}

      <DeviceNetworkChangeStatusAlert change={status?.network ?? null} />

      {status?.countsChanged && <Alert color="yellow">{UI_MESSAGES.devices.countsChanged}</Alert>}

      {/* Только у принятого: с непринятым чужой модели связь не держится, причину даёт статус. Модель
          неизвестна выпуску — тоже статус (device.modelUnknown); сравнивать не с чем. */}
      {device.adoptionState !== 'new' && catalogLabel !== null && device.modelCheck !== null && device.modelCheck !== 'ok' && (
        <Alert color="orange">{UI_MESSAGES.devices.catalog.modelCheckNote(catalogLabel, reportedModelLabel(device))}</Alert>
      )}

      <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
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
              [
                UI_MESSAGES.devices.catalog.identityModel,
                catalogLabel ?? (
                  <Text span size="sm" c="dimmed">
                    {UI_MESSAGES.devices.catalog.unknownModel}
                  </Text>
                ),
              ],
              // Что сообщило устройство — для сверки со строкой выше.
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

        <DevicePlacementSection device={device} />
      </SimpleGrid>

      {/* Домофония — только у модели, где она есть (справочник, ADR-0046), и только включённая (ADR-0052). */}
      {intercom && catalogEntry?.intercom && <DeviceIntercomSection device={device} status={status} />}

      {/* Диагностика — SIP и справочник номеров: выключенной домофонии показывать нечего, опроса нет. */}
      {intercom && catalogEntry?.intercom && device.adoptionState !== 'new' && <DeviceDiagnosticsSection deviceId={device.id} />}

      {/* Настройки — у любого устройства: параметры сохраняются и без связи, терминал догонит. */}
      <DeviceSettingsPanel device={device} status={status} />

      {/* Синхронизация — только принятого: непринятому система ничего не записывает (шаг 116). */}
      {device.adoptionState === 'adopted' && <DeviceSyncPanel device={device} status={status} />}

      {/* Шаг 105: страница открыта под devices.view, журнал — под своим правом. */}
      <PermissionGate permission="journal.view">
        <RecentEvents subject={{ deviceId: device.id }} />
      </PermissionGate>

      <Modal
        opened={confirmingCertificate}
        onClose={() => setConfirmingCertificate(false)}
        title={UI_MESSAGES.devices.confirmCertificate}
      >
        {confirmingCertificate && <DeviceProbePanel deviceId={device.id} probe={probe} />}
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

/** Блок страницы; `footer` прижат к низу — блоки ряда одной высоты, кнопка не прыгает от данных. */
function Section({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <Paper withBorder p="md">
      <Stack gap="sm" h="100%">
        <Title order={4}>{title}</Title>
        {children}
        {footer && <Group mt="auto">{footer}</Group>}
      </Stack>
    </Paper>
  );
}

/**
 * Размещение двери (шаг 133): зона, вторая сторона, направления терминала и
 * кнопки. Окно — то же, что на экране «Территории» (шаг 132); зоны для него —
 * справочным маршрутом под devices.manage и только при открытом окне.
 */
function DevicePlacementSection({ device }: { device: DeviceItem }) {
  const [opened, setOpened] = useState(false);
  const canViewZones = usePermission('territories.view');
  const reference = useQuery({
    queryKey: queryKeys.devices.placementReference,
    queryFn: devicesApi.placementReference,
    enabled: opened,
  });
  const placement = device.placement;
  const close = () => setOpened(false);

  return (
    <Section
      title={UI_MESSAGES.devices.placementTitle}
      footer={
        <GatedButton
          permission="devices.manage"
          variant="default"
          size="xs"
          loading={opened && reference.isPending}
          onClick={() => setOpened(true)}
        >
          {placement ? UI_MESSAGES.common.edit : UI_MESSAGES.territories.place}
        </GatedButton>
      }
    >
      {placement ? (
        <DeviceFields
          rows={[
            [
              UI_MESSAGES.territories.zone,
              <PlacementZoneName key="zone" zone={placement.territory} link={canViewZones} />,
            ],
            [
              UI_MESSAGES.territories.outer,
              placement.outer ? (
                <PlacementZoneName key="outer" zone={placement.outer} link={false} />
              ) : (
                UI_MESSAGES.territories.outside
              ),
            ],
            [
              UI_MESSAGES.territories.columnTerminal,
              <MovementBadge key="terminal" wrap movement={placementMovement(placement, 'terminalDirection')} />,
            ],
            [
              UI_MESSAGES.territories.columnButton,
              <MovementBadge key="button" wrap movement={placementMovement(placement, 'buttonDirection')} />,
            ],
          ]}
        />
      ) : (
        <Text size="sm" c="orange">
          {UI_MESSAGES.devices.notPlaced}
        </Text>
      )}

      {opened && reference.isSuccess && (
        <DevicePlacementModal zones={reference.data.territories} device={device} onClose={close} />
      )}
      {opened && reference.isError && (
        <Modal opened onClose={close} title={UI_MESSAGES.territories.placementTitleOf(device.name)}>
          <Alert color="red" title={reference.error.message}>
            <Button variant="light" onClick={() => reference.refetch()}>
              {UI_MESSAGES.common.retry}
            </Button>
          </Alert>
        </Modal>
      )}
    </Section>
  );
}

/** SIP и справочник номеров (шаг 214). Регистрация не пишет журнал — опрос раз в 5 с. */
function DeviceDiagnosticsSection({ deviceId }: { deviceId: string }) {
  const diagnostics = useQuery({
    queryKey: queryKeys.devices.diagnostics(deviceId),
    queryFn: () => devicesApi.diagnostics(deviceId),
    refetchInterval: 5_000,
  });
  if (!diagnostics.data) return null;
  return (
    <SectionCard title={UI_MESSAGES.devices.diagnosticsTitle} icon={<IconPhone size={16} />}>
      <Stack gap={4}>
        {diagnostics.data.sip && <Text size="sm">{diagnostics.data.sip.line}</Text>}
        {diagnostics.data.phonebook && <Text size="sm">{diagnostics.data.phonebook.line}</Text>}
      </Stack>
    </SectionCard>
  );
}

/**
 * Видео и разговор (шаг 177): окно `IntercomModal`. Только на связи: сервер
 * откроет поток лишь включённому, принятому устройству на связи — без связи
 * вместо недоступной кнопки причина.
 */
function DeviceIntercomSection({ device, status }: { device: DeviceItem; status: DeviceStatus | null }) {
  const canUse = usePermission('intercom.use');
  const canManage = usePermission('intercom.manage');
  const [opened, setOpened] = useState(false);
  if (!canUse && !canManage) return null;
  const available = device.enabled && device.adoptionState !== 'new' && status?.state === 'online';
  return (
    <SectionCard
      title={canUse ? UI_MESSAGES.intercom.sectionTitle : UI_MESSAGES.intercom.numbers.deviceSectionTitle}
      icon={canUse ? <IconVideo size={16} /> : <IconDialpad size={16} />}
    >
      <Stack gap="md">
        {canUse && (
          <Group justify="space-between" gap="sm">
            <Text size="sm" c="dimmed">
              {available ? UI_MESSAGES.intercom.sectionText : UI_MESSAGES.intercom.sectionNeedsOnline}
            </Text>
            <Button variant="default" leftSection={<IconVideo size={18} />} disabled={!available} onClick={() => setOpened(true)}>
              {UI_MESSAGES.intercom.open}
            </Button>
          </Group>
        )}
        {canManage && <DeviceCenterSelect deviceId={device.id} />}
      </Stack>
      {canUse && <IntercomModal device={device} opened={opened} onClose={() => setOpened(false)} />}
    </SectionCard>
  );
}

/**
 * Имя зоны в блоке размещения. Скрытая — с бейджем и без ссылки: экран
 * «Территории» скрытую зону не открывает.
 */
function PlacementZoneName({ zone, link }: { zone: TerritoryRef; link: boolean }) {
  if (zone.deleted) {
    return (
      <Group gap={6} wrap="nowrap">
        <Text size="sm" c="dimmed">
          {zone.name}
        </Text>
        <Badge color="gray">{UI_MESSAGES.devices.zoneHiddenBadge}</Badge>
      </Group>
    );
  }
  if (!link) return zone.name;
  return (
    <Anchor
      size="sm"
      // renderRoot, а не component={Link}: полиморфный component теряет типы search маршрута.
      renderRoot={(props) => <Link {...props} to="/territories" search={{ zone: zone.id }} />}
    >
      {zone.name}
    </Anchor>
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

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function DeviceRouteComponent() {
  return (
    <PermissionGate permission="devices.view" fallback={<NoAccess />}>
      <DevicePage />
    </PermissionGate>
  );
}
