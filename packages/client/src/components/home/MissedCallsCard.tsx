import { Button, Group, Image, Modal, Stack, Text, UnstyledButton } from '@mantine/core';
import { UI_MESSAGES, missedCallSnapshotUrl, type MissedCallView } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { intercomApi } from '../../api/intercom';
import { usePermission } from '../../hooks/usePermission';
import { formatShortTime } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { SectionCard } from '../common/SectionCard';
import { IconCamera, IconPhoneOff, IconVideo } from '../icons';
import { IntercomModal } from '../intercom/IntercomModal';
import type { IntercomDevice } from '../intercom/IntercomPanel';

const T = UI_MESSAGES.intercom.missed;
const DAY_MS = 24 * 60 * 60_000;

/**
 * Мои пропущенные вызовы домофона за сутки (шаг 217): снимок звонящего,
 * откуда и на какой номер, почему пропущен. Пусто — блока нет. Живой: адресный
 * кадр `intercom.callForMe` после пропущенного перечитывает ключ (карта SSE).
 * «Видео» — окно терминала шага 177, только с `intercom.use`.
 */
export function MissedCallsCard() {
  const canUse = usePermission('intercom.use');
  const query = useQuery({
    queryKey: queryKeys.intercom.missed,
    queryFn: () => intercomApi.myMissed(new Date(Date.now() - DAY_MS).toISOString()),
  });
  const [shown, setShown] = useState<MissedCallView | null>(null);
  const [video, setVideo] = useState<IntercomDevice | null>(null);
  const rows = query.data ?? [];
  if (rows.length === 0) return null;

  return (
    <SectionCard title={T.title} icon={<IconPhoneOff size={16} />}>
      <Stack gap="sm">
        {rows.map((call) => (
          <Group key={call.id} gap="sm" wrap="nowrap" align="center">
            <Thumbnail call={call} onOpen={() => setShown(call)} />
            <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
              <Text size="sm">
                {formatShortTime(call.occurredAt)} · {T.route(call.device.name, call.number.number, call.number.name)}
              </Text>
              <Text size="xs" c="dimmed">
                {T.reasons[call.reason]} · {T.ringSeconds(call.ringSeconds)}
              </Text>
            </Stack>
            {canUse && call.device.id && (
              <Button
                size="compact-sm"
                variant="subtle"
                leftSection={<IconVideo size={14} />}
                onClick={() => setVideo({ id: call.device.id!, name: call.device.name, placement: null })}
              >
                {T.video}
              </Button>
            )}
          </Group>
        ))}
      </Stack>

      <Modal opened={shown !== null} onClose={() => setShown(null)} title={T.snapshot} size="lg" centered>
        {shown && (
          <Stack gap="xs">
            <Image src={missedCallSnapshotUrl(shown.id)} alt={T.snapshot} radius="sm" mah="70vh" fit="contain" />
            <Text size="sm" c="dimmed">
              {formatShortTime(shown.occurredAt)} · {T.route(shown.device.name, shown.number.number, shown.number.name)}
            </Text>
          </Stack>
        )}
      </Modal>

      {video && <IntercomModal device={video} opened onClose={() => setVideo(null)} />}
    </SectionCard>
  );
}

/** Миниатюра снимка, как кадр прохода в журнале; без снимка — пустая плашка. */
function Thumbnail({ call, onOpen }: { call: MissedCallView; onOpen: () => void }) {
  const [loaded, setLoaded] = useState(false);
  if (!call.hasSnapshot) {
    return (
      <span className="rx-thumb" data-empty title={T.noSnapshot} aria-label={T.noSnapshot}>
        <IconCamera size={16} />
      </span>
    );
  }
  return (
    <UnstyledButton className="rx-thumb" onClick={onOpen} aria-label={T.snapshot} title={T.snapshot}>
      <Image
        src={missedCallSnapshotUrl(call.id)}
        alt=""
        w="100%"
        h="100%"
        fit="cover"
        decoding="async"
        data-loaded={loaded || undefined}
        onLoad={() => setLoaded(true)}
      />
    </UnstyledButton>
  );
}
