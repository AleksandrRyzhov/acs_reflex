import { Alert, Anchor, Badge, Button, Center, Group, Loader, Stack, Table, Text } from '@mantine/core';
import { UI_MESSAGES, type AccessEventEntry, type AccessEventSeverity } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { accessEventsApi, type AccessEventsListParams } from '../../api/access-events';
import { usePermission } from '../../hooks/usePermission';
import { formatDateTime } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { SectionCard } from '../common/SectionCard';
import { IconDoor } from '../icons';

const MESSAGES = UI_MESSAGES.accessEvents;

/** Сколько проходов в карточке; остальное — по ссылке «Все проходы» в журнале. */
const RECENT_LIMIT = 10;

/**
 * Период блока. Не сутки, как в журнале: «последние проходы» сотрудника,
 * пришедшего позавчера, не должны быть пустыми. Проходы сотрудника берутся
 * по индексу (persona_id, occurred_at), устройства — по индексу времени до
 * первой страницы, так что длинный период выборку не утяжеляет.
 */
const RECENT_DAYS = 30;

const SEVERITY_COLORS: Record<AccessEventSeverity, string | undefined> = {
  info: undefined,
  warning: 'orange.8',
  alarm: 'red.8',
};

type Subject = { personaId: string } | { deviceId: string };

/**
 * Последние проходы в карточке сотрудника или устройства (шаг 105). Монтируется
 * под `accessEvents.view`. В отличие от журнала, обновляется сам по сигналу
 * accessEvents.appended (карта SSE): ни фильтров, ни подгрузки у блока нет, и
 * кнопка «показать новые» здесь была бы лишним шагом.
 *
 * Первая страница журнала (50 строк) с нужным фильтром — отдельного API нет:
 * страница журнала фиксирована и без параметра limit (шаг 103), лишние
 * строки просто не показываются.
 *
 * `bare` — без своей карточки, для шторки (профиль сотрудника, шаг 70):
 * заголовок там уже даёт сама шторка.
 */
export function RecentAccessEvents({ subject, bare = false }: { subject: Subject; bare?: boolean }) {
  // Начало периода — один раз на монтирование: вычисленное на каждом рендере,
  // оно меняло бы ключ запроса и перезапрашивало бы блок бесконечно.
  const [from] = useState(() => new Date(Date.now() - RECENT_DAYS * 24 * 3_600_000).toISOString());
  const params: AccessEventsListParams =
    'personaId' in subject ? { from, personas: [subject.personaId] } : { from, devices: [subject.deviceId] };

  const query = useQuery({
    queryKey: queryKeys.accessEvents.recent(params),
    queryFn: () => accessEventsApi.list(params),
  });

  const rows = query.data?.items.slice(0, RECENT_LIMIT) ?? [];
  // В карточке сотрудника другая сторона прохода — устройство, в карточке устройства — сотрудник.
  const showsDevice = 'personaId' in subject;

  const allLink = (
    <Anchor
      size="sm"
      renderRoot={(props) => (
        <Link
          {...props}
          to="/access-events"
          search={'personaId' in subject ? { persona: subject.personaId } : { device: subject.deviceId }}
        />
      )}
    >
      {MESSAGES.recentAll}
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
        <Alert color="red" title={MESSAGES.loadError}>
          <Button variant="default" size="xs" onClick={() => void query.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed">
          {MESSAGES.recentEmpty}
        </Text>
      )}

      {rows.length > 0 && (
        <Table verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{MESSAGES.columnTime}</Table.Th>
              <Table.Th>{MESSAGES.columnEvent}</Table.Th>
              <Table.Th>{showsDevice ? MESSAGES.columnDevice : MESSAGES.columnPersona}</Table.Th>
              <Table.Th>{MESSAGES.columnDirection}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((entry) => (
              <Table.Tr key={`${entry.deviceId}:${entry.serialNo}:${entry.occurredAt}`}>
                <Table.Td>{formatDateTime(entry.occurredAt)}</Table.Td>
                <Table.Td>
                  <Text
                    size="sm"
                    c={SEVERITY_COLORS[entry.severity]}
                    fw={entry.severity === 'info' ? undefined : 600}
                    title={entry.code}
                  >
                    {entry.title}
                  </Text>
                </Table.Td>
                <Table.Td>{showsDevice ? <DeviceName entry={entry} /> : <PersonaName entry={entry} />}</Table.Td>
                <Table.Td>
                  {entry.direction === 'in'
                    ? MESSAGES.directionIn
                    : entry.direction === 'out'
                      ? MESSAGES.directionOut
                      : UI_MESSAGES.common.emptyValue}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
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
    <SectionCard title={MESSAGES.recentTitle} icon={<IconDoor size={16} />} aside={allLink}>
      {content}
    </SectionCard>
  );
}

/** Ссылка — только с правом открыть страницу устройства, как в журнале. */
function DeviceName({ entry }: { entry: AccessEventEntry }) {
  const allowed = usePermission('devices.view');
  const deviceId = entry.deviceId;
  if (!allowed) return entry.deviceName;
  return (
    <Anchor size="sm" renderRoot={(props) => <Link {...props} to="/devices/$deviceId" params={{ deviceId }} />}>
      {entry.deviceName}
    </Anchor>
  );
}

/**
 * Карточка устройства открыта под `devices.view`, карточка сотрудника — под
 * `personas.view`: ссылка на сотрудника — только с этим правом. Чужой на
 * терминале — имя или номер с терминала, как в журнале.
 */
function PersonaName({ entry }: { entry: AccessEventEntry }) {
  const allowed = usePermission('personas.view');
  if (entry.personaId === null || entry.personaName === null) {
    const stranger = entry.deviceUserName ?? (entry.employeeNo ? MESSAGES.employeeNo(entry.employeeNo) : null);
    if (stranger === null) return entry.cardNo ? MESSAGES.card(entry.cardNo) : UI_MESSAGES.common.emptyValue;
    return (
      <Text size="sm">
        {stranger}{' '}
        <Text span size="xs" c="dimmed">
          ({MESSAGES.unknownPerson})
        </Text>
      </Text>
    );
  }

  const personaId = entry.personaId;
  return (
    <Group gap={6} wrap="nowrap">
      {allowed ? (
        <Anchor size="sm" renderRoot={(props) => <Link {...props} to="/personas/$personaId" params={{ personaId }} />}>
          {entry.personaName}
        </Anchor>
      ) : (
        <Text size="sm">{entry.personaName}</Text>
      )}
      {entry.personaDeleted && (
        <Badge size="xs" color="gray" variant="light">
          {MESSAGES.personaDeleted}
        </Badge>
      )}
    </Group>
  );
}
