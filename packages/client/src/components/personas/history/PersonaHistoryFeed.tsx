import { Alert, Button, Center, Loader, Spoiler, Stack, Text, Timeline } from '@mantine/core';
import {
  PERSONA_HISTORY_DATE_FIELDS,
  UI_MESSAGES,
  type PersonaFieldChange,
  type PersonaHistoryEntry,
  type PersonaHistoryField,
} from '@reflex/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { personasApi } from '../../../api/personas';
import { formatDateOnly, formatDateTime } from '../../../lib/format';
import { queryKeys } from '../../../lib/query-keys';

const T = UI_MESSAGES.personaHistory;

const DATE_FIELDS: ReadonlySet<PersonaHistoryField> = new Set(PERSONA_HISTORY_DATE_FIELDS);

/**
 * Три строки текста size="sm": 14px × line-height 1.55 ≈ 22px на строку.
 * Spoiler Mantine принимает высоту в пикселях, а не в строках.
 */
const NOTE_MAX_HEIGHT = 66;

/**
 * Лента «История изменений» сотрудника (шаг 74). Не знает, где стоит:
 * карточка сейчас, Drawer удалённого сотрудника — на шаге 78.
 *
 * Порядок и состав записей — как отдал сервер: ничего не фильтруем
 * и не группируем. Обновляется только инвалидацией: ключ лежит под
 * 'personas', и SSE persona.* перечитывает его вместе с карточкой.
 */
export function PersonaHistoryFeed({ personaId }: { personaId: string }) {
  const history = useInfiniteQuery({
    queryKey: queryKeys.personas.history(personaId),
    queryFn: ({ pageParam }) => personasApi.history(personaId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  if (history.isPending) {
    return (
      <Center py="md">
        <Loader />
      </Center>
    );
  }

  if (history.isError) {
    return (
      <Alert color="red" title={history.error.message}>
        <Button variant="light" onClick={() => history.refetch()}>
          {UI_MESSAGES.common.retry}
        </Button>
      </Alert>
    );
  }

  const entries = history.data.pages.flatMap((page) => page.items);

  if (entries.length === 0) {
    return <Text c="dimmed">{T.empty}</Text>;
  }

  return (
    <Stack gap="md">
      <Timeline bulletSize={12} lineWidth={2}>
        {entries.map((entry) => (
          <Timeline.Item key={entry.id} title={entry.title}>
            <HistoryEntryBody entry={entry} />
          </Timeline.Item>
        ))}
      </Timeline>

      {history.hasNextPage && (
        <Button
          variant="default"
          loading={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
        >
          {T.loadMore}
        </Button>
      )}
    </Stack>
  );
}

function HistoryEntryBody({ entry }: { entry: PersonaHistoryEntry }) {
  const actor = entry.actorNameSnapshot ?? entry.actorLoginSnapshot ?? UI_MESSAGES.journal.systemActor;
  // У создания все before — null: это начальные значения, «— → Общая» читалось бы как изменение.
  const onlyAfter = entry.type === 'persona.created';

  return (
    <Stack gap={4}>
      <Text size="xs" c="dimmed">
        {formatDateTime(entry.occurredAt)} · {actor}
      </Text>

      {entry.identifierValue !== null && (
        <Text size="sm" ff="monospace">
          {entry.identifierValue}
        </Text>
      )}

      {entry.changes.map((change) => (
        <ChangeLine key={change.field} change={change} onlyAfter={onlyAfter} />
      ))}
    </Stack>
  );
}

function ChangeLine({ change, onlyAfter }: { change: PersonaFieldChange; onlyAfter: boolean }) {
  const after = formatValue(change.field, change.after);
  const value = onlyAfter ? after : T.change(formatValue(change.field, change.before), after);

  const line = (
    // pre-wrap — переносы строк примечания как их ввели.
    <Text size="sm" style={change.field === 'note' ? { whiteSpace: 'pre-wrap' } : undefined}>
      <Text span size="sm" c="dimmed">
        {T.fields[change.field]}:
      </Text>{' '}
      {value}
    </Text>
  );

  // Примечание — до 1000 символов (и вдвое больше в «было → стало»): свёрнуто, чтобы не раздувать ленту.
  if (change.field === 'note') {
    return (
      <Spoiler maxHeight={NOTE_MAX_HEIGHT} showLabel={T.showMore} hideLabel={T.showLess}>
        {line}
      </Spoiler>
    );
  }

  return line;
}

/** Даты — разбором строки, не `new Date` (иначе сдвиг на сутки, «Даты без времени» в _PATTERNS.md). */
function formatValue(field: PersonaHistoryField, value: string | null): string {
  if (value === null) return UI_MESSAGES.common.emptyValue;
  return DATE_FIELDS.has(field) ? formatDateOnly(value) : value;
}
