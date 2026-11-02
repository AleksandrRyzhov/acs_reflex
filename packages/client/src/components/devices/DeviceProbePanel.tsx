import { Alert, Button, Center, Code, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { UI_MESSAGES, type DeviceProbeResult } from '@reflex/shared';
import { Capabilities, IdentityTable } from './DeviceIdentity';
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
