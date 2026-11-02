import { Badge, Group, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import { UI_MESSAGES, type DeviceCapabilitySummary, type DeviceIdentity } from '@reflex/shared';
import { catalogModelLabelOf } from './DeviceModelSelect';

const T = UI_MESSAGES.devices;

/**
 * Что сообщил о себе терминал при проверке связи: панель проверки (шаг 92) и
 * карточка терминала в мастере добавления (шаг 225). С `catalogModel` первая
 * строка — производитель и модель из справочника, а не `deviceInfo.model`;
 * с `host` — последняя строка, адрес.
 */
export function IdentityTable({ identity, catalogModel, host }: { identity: DeviceIdentity; catalogModel?: string; host?: string }) {
  const rows: Array<[string, string | null]> = [
    catalogModel === undefined
      ? [T.model, identity.model]
      : [T.catalog.identityModel, catalogModelLabelOf(catalogModel) ?? T.catalog.unknownModel],
    [T.serialNumber, identity.serialNumber],
    [T.macAddress, identity.macAddress],
    [T.firmwareVersion, identity.firmwareVersion],
  ];
  if (host !== undefined) rows.push([T.address, host]);
  return (
    <Table withRowBorders={false} verticalSpacing={4}>
      <Table.Tbody>
        {rows.map(([label, value]) => (
          <Table.Tr key={label}>
            <Table.Td c="dimmed" w="40%">
              {label}
            </Table.Td>
            <Table.Td style={{ wordBreak: 'break-all' }}>{value ?? '—'}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/** Ёмкость и возможности терминала по `device_capabilities`. */
export function Capabilities({ capabilities }: { capabilities: DeviceCapabilitySummary }) {
  const capacity: Array<[string, number | null]> = [
    [T.maxPersons, capabilities.maxPersons],
    [T.maxCards, capabilities.maxCards],
    [T.maxFaces, capabilities.maxFaces],
  ];
  const features: Array<[string, boolean]> = [
    [T.capabilityCards, capabilities.cards],
    [T.capabilityFaces, capabilities.faces],
    [T.capabilityEvents, capabilities.events],
    [T.capabilityCaptureFace, capabilities.captureFace],
    [T.capabilityCaptureCard, capabilities.captureCard],
    [T.capabilityDoorControl, capabilities.doorControl],
  ];
  return (
    <Stack gap="sm">
      <SimpleGrid cols={3}>
        {capacity.map(([label, value]) => (
          <Stack key={label} gap={0}>
            <Text size="xs" c="dimmed">
              {label}
            </Text>
            <Text fw={500}>{value ?? T.capacityUnknown}</Text>
          </Stack>
        ))}
      </SimpleGrid>
      <Group gap="xs">
        {features.map(([label, supported]) => (
          <Badge key={label} variant="light" color={supported ? 'green' : 'gray'}>
            {T.capabilityState(label, supported)}
          </Badge>
        ))}
      </Group>
    </Stack>
  );
}
