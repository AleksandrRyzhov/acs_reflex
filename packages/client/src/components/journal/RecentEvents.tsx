import { Alert, Anchor, Button, Center, Group, Loader, Stack, Table, Text } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { journalApi, type JournalListParams } from '../../api/journal';
import { usePermission } from '../../hooks/usePermission';
import { journalEntryKey } from '../../lib/journal-feed';
import { queryKeys } from '../../lib/query-keys';
import { SectionCard } from '../common/SectionCard';
import { IconHistory } from '../icons';
import { EventCell, PersonaCell, SourceCell, TimeCell } from './JournalCells';

const T = UI_MESSAGES.journal;

/** Сколько событий в карточке; остальное — по ссылке «Открыть в журнале». */
const RECENT_LIMIT = 10;

/**
 * Период блока. Не сутки, как в журнале: история сотрудника, пришедшего
 * позавчера, не должна быть пустой. События сотрудника берутся по индексу
 * (persona_id, occurred_at, id), устройства — по уникальному индексу
 * (device_id, occurred_at, …), так что длинный период выборку не утяжеляет.
 */
const RECENT_DAYS = 30;

type Subject = { personaId: string } | { deviceId: string };

/**
 * Последние события в карточке сотрудника или устройства (шаг 105, ADR-0023):
 * у сотрудника — его проходы и действия с его карточкой одной лентой, у
 * устройства — события терминала и записи о нём (связь, настройки).
 * Монтируется под `journal.view`. Живой, как журнал: его будят те же сигналы
 * (карта SSE), а кнопки «показать новые» здесь нет.
 *
 * Первая страница журнала (50 строк) с нужным фильтром — отдельного API нет:
 * страница фиксирована и без параметра limit, лишние строки не показываются.
 *
 * `bare` — без своей карточки, для шторки (профиль сотрудника, шаг 70):
 * заголовок там уже даёт сама шторка.
 */
export function RecentEvents({ subject, bare = false }: { subject: Subject; bare?: boolean }) {
  const canViewPersonas = usePermission('personas.view');
  const canViewDevices = usePermission('devices.view');
  // Начало периода — один раз на монтирование: вычисленное на каждом рендере,
  // оно меняло бы ключ запроса и перезапрашивало бы блок бесконечно.
  const [from] = useState(() => new Date(Date.now() - RECENT_DAYS * 24 * 3_600_000).toISOString());
  const forPersona = 'personaId' in subject;
  const params: JournalListParams = forPersona ? { from, personas: [subject.personaId] } : { from, devices: [subject.deviceId] };

  const query = useQuery({
    queryKey: queryKeys.journal.recent(params),
    queryFn: () => journalApi.list(params),
  });

  const rows = query.data?.items.slice(0, RECENT_LIMIT) ?? [];

  const allLink = (
    <Anchor
      size="sm"
      renderRoot={(props) => (
        <Link
          {...props}
          to="/journal"
          search={forPersona ? { persona: subject.personaId, period: 'month' } : { device: subject.deviceId, period: 'month' }}
        />
      )}
    >
      {T.recentAll}
    </Anchor>
  );

  const content = (
    <>
      {query.isPending && (
        <Center py="md">
          <Loader size="sm" />
        </Center>
      )}

      {query.isError && (
        <Alert color="red" title={T.loadError}>
          <Button variant="default" size="xs" onClick={() => void query.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed">
          {T.recentEmpty}
        </Text>
      )}

      {rows.length > 0 && (
        <Table.ScrollContainer minWidth={560} type="native">
          <Table verticalSpacing={6}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={150}>{T.columnTime}</Table.Th>
                <Table.Th>{T.columnEvent}</Table.Th>
                {/* В карточке сотрудника другая сторона события — устройство или оператор, в карточке устройства — сотрудник. */}
                <Table.Th>{forPersona ? T.columnSource : T.columnPersona}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((entry) => (
                <Table.Tr key={journalEntryKey(entry)}>
                  <Table.Td>
                    <TimeCell entry={entry} />
                  </Table.Td>
                  <Table.Td>
                    <EventCell entry={entry} />
                  </Table.Td>
                  <Table.Td>
                    {forPersona ? (
                      <SourceCell entry={entry} link={canViewDevices} />
                    ) : (
                      <PersonaCell entry={entry} link={canViewPersonas} withDepartment={false} />
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </>
  );

  if (bare) {
    return (
      <Stack gap="sm">
        <Group justify="flex-end">{allLink}</Group>
        {content}
      </Stack>
    );
  }

  return (
    <SectionCard title={forPersona ? T.recentPersonaTitle : T.recentDeviceTitle} icon={<IconHistory size={16} />} aside={allLink}>
      {content}
    </SectionCard>
  );
}
