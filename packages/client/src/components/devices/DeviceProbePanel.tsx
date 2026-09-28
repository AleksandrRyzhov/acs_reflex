import { Alert, Badge, Button, Center, Code, Group, Loader, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { UI_MESSAGES, type DeviceCapabilitySummary, type DeviceIdentity, type DeviceProbeResult } from '@reflex/shared';
import type { useDeviceProbe } from './useDeviceProbe';

export interface DeviceProbePanelProps {
  deviceId: string;
  probe: ReturnType<typeof useDeviceProbe>;
}

/** Итог проверки связи (шаг 92): отпечаток на подтверждение или идентичность и возможности. */
export function DeviceProbePanel({ deviceId, probe }: DeviceProbePanelProps) {
  const retry = () => probe.mutate({ deviceId });

  if (probe.isPending) {
    return (
      <Center py="xl">
        <Stack align="center" gap="sm">
          <Loader />
          <Text c="dimmed">{UI_MESSAGES.devices.probeRunning}</Text>
        </Stack>
      </Center>
    );
  }

  if (probe.isError) {
    return (
      <Stack gap="md">
        <Alert color="red">{probe.error.message}</Alert>
        <Group justify="flex-end">
          <Button variant="light" onClick={retry}>
            {UI_MESSAGES.devices.probeRetry}
          </Button>
        </Group>
      </Stack>
    );
  }

  if (!probe.data) return null;
  const result = probe.data;

  if (result.outcome === 'certificateUntrusted') {
    return (
      <Stack gap="md">
        <Alert color="yellow" title={UI_MESSAGES.devices.certificateTitle}>
          {result.pinnedFingerprint === null ? UI_MESSAGES.devices.certificateNew : UI_MESSAGES.devices.certificateChanged}
        </Alert>
        <Fingerprint label={UI_MESSAGES.devices.certificateFingerprint} value={result.fingerprint} />
        {result.pinnedFingerprint !== null && (
          <Fingerprint label={UI_MESSAGES.devices.certificatePinnedFingerprint} value={result.pinnedFingerprint} />
        )}
        <Group justify="flex-end">
          <Button onClick={() => probe.mutate({ deviceId, trustedFingerprint: result.fingerprint })}>
            {UI_MESSAGES.devices.certificateTrust}
          </Button>
        </Group>
      </Stack>
    );
  }

  return <Connected result={result} onRetry={retry} />;
}

function Fingerprint({ label, value }: { label: string; value: string }) {
  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>
        {label}
      </Text>
      <Code block style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
        {value}
      </Code>
    </Stack>
  );
}

function Connected({
  result,
  onRetry,
}: {
  result: Extract<DeviceProbeResult, { outcome: 'connected' }>;
  onRetry: () => void;
}) {
  return (
    <Stack gap="md">
      <Alert color="green" title={UI_MESSAGES.devices.probeConnected}>
        {result.certificate === null ? UI_MESSAGES.devices.certificateNone : UI_MESSAGES.devices.certificatePinned}
      </Alert>

      <Title order={5}>{UI_MESSAGES.devices.identityTitle}</Title>
      <IdentityTable identity={result.identity} />
      {result.certificate !== null && (
        <Fingerprint label={UI_MESSAGES.devices.certificateFingerprint} value={result.certificate.fingerprint} />
      )}

      <Title order={5}>{UI_MESSAGES.devices.capabilitiesTitle}</Title>
      <Capabilities capabilities={result.capabilities} />

      <Group justify="flex-end">
        <Button variant="light" onClick={onRetry}>
          {UI_MESSAGES.devices.probeRetry}
        </Button>
      </Group>
    </Stack>
  );
}

function IdentityTable({ identity }: { identity: DeviceIdentity }) {
  const rows: Array<[string, string | null]> = [
    [UI_MESSAGES.devices.model, identity.model],
    [UI_MESSAGES.devices.serialNumber, identity.serialNumber],
    [UI_MESSAGES.devices.macAddress, identity.macAddress],
    [UI_MESSAGES.devices.firmwareVersion, identity.firmwareVersion],
  ];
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

function Capabilities({ capabilities }: { capabilities: DeviceCapabilitySummary }) {
  const capacity: Array<[string, number | null]> = [
    [UI_MESSAGES.devices.maxPersons, capabilities.maxPersons],
    [UI_MESSAGES.devices.maxCards, capabilities.maxCards],
    [UI_MESSAGES.devices.maxFaces, capabilities.maxFaces],
  ];
  const features: Array<[string, boolean]> = [
    [UI_MESSAGES.devices.capabilityCards, capabilities.cards],
    [UI_MESSAGES.devices.capabilityFaces, capabilities.faces],
    [UI_MESSAGES.devices.capabilityEvents, capabilities.events],
    [UI_MESSAGES.devices.capabilityCaptureFace, capabilities.captureFace],
    [UI_MESSAGES.devices.capabilityCaptureCard, capabilities.captureCard],
    [UI_MESSAGES.devices.capabilityDoorControl, capabilities.doorControl],
  ];
  return (
    <Stack gap="sm">
      <SimpleGrid cols={3}>
        {capacity.map(([label, value]) => (
          <Stack key={label} gap={0}>
            <Text size="xs" c="dimmed">
              {label}
            </Text>
            <Text fw={500}>{value ?? UI_MESSAGES.devices.capacityUnknown}</Text>
          </Stack>
        ))}
      </SimpleGrid>
      <Group gap="xs">
        {features.map(([label, supported]) => (
          <Badge key={label} variant="light" color={supported ? 'green' : 'gray'}>
            {UI_MESSAGES.devices.capabilityState(label, supported)}
          </Badge>
        ))}
      </Group>
    </Stack>
  );
}
