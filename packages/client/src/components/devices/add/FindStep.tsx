import { Alert, Badge, Button, Group, Loader, Paper, Radio, Skeleton, Stack, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMediaQuery } from '@mantine/hooks';
import {
  UI_MESSAGES,
  catalogModelSchema,
  findCatalogModel,
  saveDeviceConnectionSchema,
  type DeviceDiscoveryResult,
  type DiscoveredDevice,
} from '@reflex/shared';
import type { UseMutationResult } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { Dispatch, ReactNode } from 'react';
import { revealFormErrors } from '../../../lib/forms';
import { formatDate } from '../../../lib/format';
import { EmptyBlock } from '../../common/EmptyBlock';
import { IconPencil, IconRefresh, IconSearch } from '../../icons';
import { DeviceModelSelect, catalogModelLabelOf } from '../DeviceModelSelect';
import { discoveredBlock, selectedDiscovered } from './discovered-state';
import type { WizardAction, WizardState } from './wizard-state';
import { WizardFooter } from './WizardFooter';

const D = UI_MESSAGES.devices;
const T = D.add;

export type DiscoverySearch = UseMutationResult<DeviceDiscoveryResult, Error, void>;

/**
 * Шаг «Найти» (шаг 225): найденное поиском в подсети сервера (шаг 222) или
 * ввод вручную — модель из справочника, затем адрес (ADR-0046, п. 9).
 * Ответ поиска — подсказка: кто отвечает по адресу, решит проверка связи.
 */
export function FindStep({ search, state, dispatch }: { search: DiscoverySearch; state: WizardState; dispatch: Dispatch<WizardAction> }) {
  const devices = search.data?.devices ?? [];
  const selected = selectedDiscovered(devices, state.selected);

  const manualForm = useForm({
    initialValues: state.manualValues,
    validate: {
      // Пустой выбор — «Выберите модель», а не текст схемы о неподдерживаемой модели.
      catalogModel: (value) =>
        value === '' ? D.catalog.modelRequired : (catalogModelSchema.safeParse(value).error?.issues[0]?.message ?? null),
      host: (value, values) => {
        if (findCatalogModel(values.catalogModel)?.driver === 'zkteco') return null;
        return saveDeviceConnectionSchema.shape.host.safeParse(value).error?.issues[0]?.message ?? null;
      },
      serialNumber: (value, values) => {
        if (findCatalogModel(values.catalogModel)?.driver !== 'zkteco') return null;
        return value.trim() === '' ? D.serialNumberPlaceholder : null;
      },
    },
  });
  const pushModel = findCatalogModel(manualForm.values.catalogModel)?.driver === 'zkteco';
  const submitManual = manualForm.onSubmit((values) => {
    const serial = values.serialNumber.trim();
    dispatch({
      type: 'toConnect',
      target: {
        catalogModel: values.catalogModel,
        host: pushModel ? serial : values.host.trim(),
        serialNumber: pushModel ? serial : undefined,
        found: null,
      },
    });
  }, revealFormErrors);
  const enterManually = () => dispatch({ type: 'manual', manual: true });

  if (state.manual) {
    return (
      <>
        <form onSubmit={submitManual}>
          <Stack gap="md">
            <DeviceModelSelect {...manualForm.getInputProps('catalogModel')} />
            {pushModel ? (
              <>
                <Text size="sm" c="dimmed">
                  {D.pushHint}
                </Text>
                <TextInput
                  label={D.serialNumber}
                  placeholder={D.serialNumberPlaceholder}
                  data-autofocus
                  {...manualForm.getInputProps('serialNumber')}
                />
              </>
            ) : (
              <TextInput label={D.host} placeholder={D.hostPlaceholder} data-autofocus {...manualForm.getInputProps('host')} />
            )}
          </Stack>
        </form>
        <WizardFooter onBack={() => dispatch({ type: 'manual', manual: false })}>
          <Button onClick={() => submitManual()}>{T.next}</Button>
        </WizardFooter>
      </>
    );
  }

  return (
    <>
      <Stack gap="sm">
        <Group gap="xs">
          <Button variant="subtle" leftSection={<IconRefresh size={16} />} disabled={search.isPending} onClick={() => search.mutate()}>
            {T.searchAgain}
          </Button>
          <Button variant="subtle" leftSection={<IconPencil size={16} />} onClick={enterManually}>
            {T.enterManually}
          </Button>
        </Group>

        {search.isPending && <Searching />}

        {search.isError && (
          <Alert color="red">
            <Stack gap="xs" align="flex-start">
              <Text size="sm">{search.error.message}</Text>
              <Button size="compact-sm" variant="default" onClick={enterManually}>
                {T.enterManuallyShort}
              </Button>
            </Stack>
          </Alert>
        )}

        {search.isSuccess && devices.length === 0 && (
          <EmptyBlock
            icon={<IconSearch size={22} />}
            title={T.emptyTitle}
            description={T.emptyDescription}
            action={
              <Button variant="default" onClick={enterManually}>
                {T.enterManuallyShort}
              </Button>
            }
          />
        )}

        {search.isSuccess && devices.length > 0 && (
          <>
            <FoundList devices={devices} selected={selected} onSelect={(macAddress) => dispatch({ type: 'select', macAddress })} />
            <Text size="xs" c="dimmed">
              {T.listHint}
            </Text>
          </>
        )}
      </Stack>
      <WizardFooter onBack={() => undefined} backDisabled>
        <Button
          disabled={selected === null}
          onClick={() =>
            selected && dispatch({ type: 'toConnect', target: { catalogModel: selected.catalogModel!, host: selected.host, found: selected } })
          }
        >
          {T.next}
        </Button>
      </WizardFooter>
    </>
  );
}

/** Поиск — около 3 с: заготовка строк, ничего не прыгает. */
function Searching() {
  return (
    <Stack gap="xs" aria-busy>
      <Group gap="sm">
        <Loader size="sm" />
        <Text size="sm" c="dimmed">
          {T.searching}
        </Text>
      </Group>
      {[0, 1, 2].map((row) => (
        <Skeleton key={row} height={44} radius="md" />
      ))}
    </Stack>
  );
}

/** Таблица, на узком — карточки; строку выбирает клик по ней целиком. */
function FoundList({
  devices,
  selected,
  onSelect,
}: {
  devices: DiscoveredDevice[];
  selected: DiscoveredDevice | null;
  onSelect: (macAddress: string) => void;
}) {
  const narrow = useMediaQuery('(max-width: 48em)') ?? false;

  if (narrow) {
    return (
      <Stack gap="xs">
        {devices.map((device) => {
          const blocked = discoveredBlock(device) !== null;
          const isSelected = selected?.macAddress === device.macAddress;
          return (
            <Paper
              key={device.macAddress}
              withBorder
              p="sm"
              className="rx-pick-card"
              data-selected={isSelected || undefined}
              data-disabled={blocked || undefined}
              onClick={() => !blocked && onSelect(device.macAddress)}
            >
              <Group align="flex-start" wrap="nowrap" gap="sm">
                <PickRadio device={device} checked={isSelected} onSelect={onSelect} />
                <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                  <ModelLabel device={device} />
                  <Text size="sm">{device.host}</Text>
                  <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                    {[device.serialNumber, device.macAddress, device.firmwareVersion].filter(Boolean).join(' · ')}
                  </Text>
                  <DeviceState device={device} inlineHints />
                </Stack>
              </Group>
            </Paper>
          );
        })}
      </Stack>
    );
  }

  // Окно уже таблицы: состояние — сразу за адресом, чтобы не уезжать за край;
  // серийный номер, MAC и прошивка — мельче, они для сверки с наклейкой.
  return (
    <Table.ScrollContainer minWidth={760} type="native">
      <Table highlightOnHover verticalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={36} />
            <Table.Th>{T.columnModel}</Table.Th>
            <Table.Th>{T.columnAddress}</Table.Th>
            <Table.Th>{T.columnState}</Table.Th>
            <Table.Th>{D.serialNumber}</Table.Th>
            <Table.Th>{D.macAddress}</Table.Th>
            <Table.Th>{D.firmwareVersion}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {devices.map((device) => {
            const blocked = discoveredBlock(device) !== null;
            const isSelected = selected?.macAddress === device.macAddress;
            return (
              <Table.Tr
                key={device.macAddress}
                className="rx-pick-row"
                data-selected={isSelected || undefined}
                data-disabled={blocked || undefined}
                onClick={() => !blocked && onSelect(device.macAddress)}
              >
                <Table.Td>
                  <PickRadio device={device} checked={isSelected} onSelect={onSelect} />
                </Table.Td>
                <Table.Td style={{ whiteSpace: 'nowrap' }}>
                  <ModelLabel device={device} />
                </Table.Td>
                <Table.Td style={{ whiteSpace: 'nowrap' }}>{device.host}</Table.Td>
                {/* Бейдж сжимается до многоточия раньше текста соседних колонок — ширина под «Другая подсеть». */}
                <Table.Td miw={170}>
                  <DeviceState device={device} />
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed" maw={160} style={{ overflowWrap: 'anywhere' }}>
                    {device.serialNumber ?? '—'}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                    {device.macAddress}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                    {device.firmwareVersion ?? '—'}
                  </Text>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

function PickRadio({ device, checked, onSelect }: { device: DiscoveredDevice; checked: boolean; onSelect: (macAddress: string) => void }) {
  return (
    <Radio
      checked={checked}
      disabled={discoveredBlock(device) !== null}
      aria-label={T.selectRow(`${modelText(device)} ${device.host}`)}
      onChange={() => onSelect(device.macAddress)}
    />
  );
}

/** Производитель и модель из справочника; модели нет в нём — как сообщило устройство; не сообщило — серым. */
function ModelLabel({ device }: { device: DiscoveredDevice }) {
  return (
    <Text size="sm" fw={500} c={device.model === null && device.catalogModel === null ? 'dimmed' : undefined}>
      {modelText(device)}
    </Text>
  );
}

function modelText(device: DiscoveredDevice): string {
  return (device.catalogModel && catalogModelLabelOf(device.catalogModel)) ?? device.model ?? T.modelUndetected;
}

/**
 * Состояние строки: почему её нельзя выбрать, иначе «был в системе» и «другая
 * подсеть». Подсказка — всплывающая в таблице, строкой под бейджем на узком
 * экране (там наведения нет).
 */
function DeviceState({ device, inlineHints = false }: { device: DiscoveredDevice; inlineHints?: boolean }) {
  const badges: Array<{ badge: ReactNode; hint: string }> = [];
  switch (discoveredBlock(device)) {
    case 'notActivated':
      badges.push({ badge: <Badge color="orange">{T.states.notActivated}</Badge>, hint: T.hints.notActivated });
      break;
    case 'inSystem': {
      const { deviceId, name } = device.inSystem!;
      badges.push({
        badge: (
          <Badge
            color="gray"
            style={{ cursor: 'pointer' }}
            renderRoot={(props) => <Link {...props} to="/devices/$deviceId" params={{ deviceId }} />}
          >
            {T.states.inSystem(name)}
          </Badge>
        ),
        hint: T.hints.inSystem(name),
      });
      break;
    }
    case 'notSupported':
      badges.push({ badge: <Badge color="gray">{T.states.notSupported}</Badge>, hint: T.hints.notSupported(device.model ?? '') });
      break;
    case 'modelUndetected':
      badges.push({ badge: <Badge color="gray">{T.states.manualOnly}</Badge>, hint: T.hints.modelUndetected });
      break;
    case 'notAllowed':
      badges.push({ badge: <Badge color="gray">{T.states.notAllowed}</Badge>, hint: T.hints.notAllowed });
      break;
    case null:
      if (device.retired) {
        badges.push({
          badge: <Badge color="brand">{T.states.retired(device.retired.name)}</Badge>,
          hint: T.hints.retired(formatDate(device.retired.deletedAt)),
        });
      }
      if (!device.sameSubnet) {
        badges.push({ badge: <Badge color="gray" variant="outline">{T.states.otherSubnet}</Badge>, hint: T.hints.otherSubnet });
      }
  }

  if (badges.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {T.states.available}
      </Text>
    );
  }
  if (inlineHints) {
    return (
      <Stack gap={4} align="flex-start">
        {badges.map(({ badge, hint }) => (
          <Stack key={hint} gap={2} align="flex-start">
            {badge}
            <Text size="xs" c="dimmed">
              {hint}
            </Text>
          </Stack>
        ))}
      </Stack>
    );
  }
  return (
    <Group gap={4}>
      {badges.map(({ badge, hint }) => (
        <Tooltip key={hint} label={hint} multiline w={280}>
          <span>{badge}</span>
        </Tooltip>
      ))}
    </Group>
  );
}
