import { Badge, Button, Group, Stack, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { UI_MESSAGES, type SystemLicenseInfo } from '@reflex/shared';
import { formatDateTime } from '../../lib/format';
import { SectionCard } from '../common/SectionCard';
import { IconKey } from '../icons';
import { LicenseReplaceModal } from '../license/LicenseReplaceModal';

const T = UI_MESSAGES.system;

/**
 * Лицензия в разделе «Система»: ключ, дата установки, состояние. Новый ключ
 * вводится, только когда он нужен (grace или ограниченный режим): действующую
 * лицензию сервер не заменяет (`license.notReplaceable`).
 */
export function LicenseCard({ license }: { license: SystemLicenseInfo | null }) {
  const [replacing, { open, close }] = useDisclosure();

  if (!license) {
    return (
      <SectionCard title={T.licenseTitle} icon={<IconKey size={16} />}>
        <Text size="sm" c="dimmed">
          {T.notActivated}
        </Text>
      </SectionCard>
    );
  }

  const badge = license.restricted ? (
    <Badge color="red" variant="light" miw="max-content">
      {T.licenseRestricted}
    </Badge>
  ) : license.degraded ? (
    <Badge color="orange" variant="light" miw="max-content">
      {T.licenseGrace(license.graceDaysLeft ?? 0)}
    </Badge>
  ) : (
    <Badge color="green" variant="light" miw="max-content">
      {T.licenseActive}
    </Badge>
  );

  return (
    <SectionCard title={T.licenseTitle} icon={<IconKey size={16} />} aside={badge}>
      <Stack gap={6}>
        <Group gap={6} wrap="nowrap">
          <Text size="sm" c="dimmed">
            {T.licenseId}:
          </Text>
          <Text size="sm" ff="monospace" truncate>
            {license.licenseId}
          </Text>
        </Group>
        <Group gap={6} wrap="nowrap">
          <Text size="sm" c="dimmed">
            {T.activatedAt}:
          </Text>
          <Text size="sm">{formatDateTime(license.activatedAt)}</Text>
        </Group>
        {(license.degraded || license.restricted) && (
          <Group mt="xs">
            <Button size="compact-sm" color={license.restricted ? 'red' : undefined} variant={license.restricted ? 'filled' : 'default'} onClick={open}>
              {UI_MESSAGES.license.enterKey}
            </Button>
          </Group>
        )}
      </Stack>
      <LicenseReplaceModal opened={replacing} onClose={close} />
    </SectionCard>
  );
}
