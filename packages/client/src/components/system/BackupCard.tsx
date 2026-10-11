import { Badge, Group, Stack, Text } from '@mantine/core';
import { BACKUP_STALE_HOURS, UI_MESSAGES, type SystemInfo } from '@reflex/shared';
import { formatDateTime } from '../../lib/format';
import { SectionCard } from '../common/SectionCard';
import { IconFolder } from '../icons';

const T = UI_MESSAGES.system;

/**
 * Резервные копии (шаг 83): когда была последняя удачная, что с последней
 * попыткой и почему она не удалась. Копии делает deploy/backup/reflex-backup.sh
 * по таймеру systemd — здесь только их состояние.
 */
export function BackupCard({ backup, now }: { backup: SystemInfo['backup']; now: number }) {
  if (!backup.configured) {
    return (
      <SectionCard title={T.backupTitle} icon={<IconFolder size={16} />}>
        <Text size="sm" c="dimmed">
          {T.backupNotConfigured}
        </Text>
      </SectionCard>
    );
  }

  const status = backup.status;
  if (!status?.lastSuccessAt) {
    return (
      <SectionCard
        title={T.backupTitle}
        icon={<IconFolder size={16} />}
        aside={
          <Badge color="red" variant="light" miw="max-content">
            {T.backupFailed}
          </Badge>
        }
      >
        <Stack gap={6}>
          <Text size="sm">{T.backupNever}</Text>
          {status?.error && <Fact label={T.backupError} value={status.error} />}
        </Stack>
      </SectionCard>
    );
  }

  const stale = now - Date.parse(status.lastSuccessAt) > BACKUP_STALE_HOURS * 3_600_000;
  const badge = !status.ok ? (
    <Badge color="red" variant="light" miw="max-content">
      {T.backupFailed}
    </Badge>
  ) : stale ? (
    <Badge color="orange" variant="light" miw="max-content">
      {T.backupStale}
    </Badge>
  ) : (
    <Badge color="green" variant="light" miw="max-content">
      {T.backupOk}
    </Badge>
  );

  return (
    <SectionCard title={T.backupTitle} icon={<IconFolder size={16} />} aside={badge}>
      <Stack gap={6}>
        <Fact label={T.backupLastSuccess} value={formatDateTime(status.lastSuccessAt)} />
        {status.lastAttemptAt && status.lastAttemptAt !== status.lastSuccessAt && (
          <Fact label={T.backupLastAttempt} value={formatDateTime(status.lastAttemptAt)} />
        )}
        {status.file && <Fact label={T.backupFile} value={status.file} mono />}
        {status.sizeBytes !== null && <Fact label={T.backupSize} value={T.backupMegabytes(status.sizeBytes)} />}
        {!status.ok && status.error && <Fact label={T.backupError} value={status.error} />}
      </Stack>
    </SectionCard>
  );
}

function Fact({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <Group gap={6} wrap="nowrap" align="baseline">
      <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
        {label}:
      </Text>
      {/* Переносится, а не обрезается: причина ошибки — длинная фраза, и её надо прочитать целиком. */}
      <Text size="sm" ff={mono ? 'monospace' : undefined} style={{ overflowWrap: 'anywhere' }}>
        {value}
      </Text>
    </Group>
  );
}
