import { Button, CopyButton, Group, Stack, Text } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { SectionCard } from '../common/SectionCard';
import { IconFileCheck } from '../icons';

const T = UI_MESSAGES.system;

/**
 * Ключ подписи отчётов (шаг 143–144): публичный ключ Ed25519, которым
 * подписан каждый выгруженный документ. Его передают аудитору — подпись
 * проверяется и без доступа к системе.
 */
export function ReportSigningCard({ publicKey }: { publicKey: string }) {
  return (
    <SectionCard title={T.signingTitle} icon={<IconFileCheck size={16} />}>
      <Stack gap={6}>
        <Text size="sm" c="dimmed">
          {T.signingKey}:
        </Text>
        <Group gap="xs" align="flex-start" wrap="nowrap">
          <Text size="sm" className="rx-hash" style={{ flex: 1 }}>
            {publicKey}
          </Text>
          <CopyButton value={publicKey}>
            {({ copied, copy }) => (
              <Button variant="default" size="compact-sm" onClick={copy}>
                {copied ? T.copied : T.copy}
              </Button>
            )}
          </CopyButton>
        </Group>
        <Text size="xs" c="dimmed">
          {T.signingKeyHint}
        </Text>
      </Stack>
    </SectionCard>
  );
}
