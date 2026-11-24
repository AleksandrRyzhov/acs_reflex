import { Button, Group, NumberInput, SegmentedControl, Select, SimpleGrid, Stack, Switch } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import {
  REPORT_MAX_THRESHOLD_MINUTES,
  REPORT_PERIOD_KINDS,
  UI_MESSAGES,
  daysInclusive,
  type ReportDefinitionMeta,
  type ReportPeriodKind,
} from '@reflex/shared';
import { useState } from 'react';
import { IconCalendar } from '../icons';
import { ArchiveToggle } from '../journal/ArchiveToggle';
import { toLocalValue } from '../journal/journal-search';
import { useArchiveBoundary } from '../journal/useArchiveBoundary';
import { DepartmentPicker, DevicePicker, PersonaPicker, TerritoryPicker } from '../pickers/ScopePickers';
import { draftFromSearch, draftPeriodStart, searchFromDraft, type ReportDraft, type ReportSearch } from './report-search';

const T = UI_MESSAGES.reports;

const PERIOD_OPTIONS = REPORT_PERIOD_KINDS.map((value) => ({ value, label: T.periods[value] }));

export interface ReportParamsFormProps {
  meta: ReportDefinitionMeta;
  /** Параметры из URL — начальное значение черновика (форма монтируется заново при их смене). */
  search: ReportSearch;
  onSubmit: (search: ReportSearch) => void;
  /** Узкий экран (форма в шторке): период — списком, а не плашками. */
  compact: boolean;
}

/**
 * Параметры отчёта (шаг 144): период и поля области из `fields` каталога.
 * Правки копятся в черновике и уходят в URL по «Сформировать» — набор текста
 * отчёт не запускает. Свой период проверяется здесь же: обе даты и не
 * длиннее `maxPeriodDays` (сервер проверит всё равно). «+ архивные события» —
 * у отчётов с `archivable` и только когда период задевает архив (шаг 239).
 */
export function ReportParamsForm({ meta, search, onSubmit, compact }: ReportParamsFormProps) {
  const [draft, setDraft] = useState<ReportDraft>(() => draftFromSearch(search, meta.defaultPeriod));
  const [datesError, setDatesError] = useState<string | null>(null);
  const change = (patch: Partial<ReportDraft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const has = (field: ReportDefinitionMeta['fields'][number]) => meta.fields.includes(field);
  const today = toLocalValue(new Date()).slice(0, 10);
  const { reachesArchive } = useArchiveBoundary();
  const archiveReached = meta.archivable ? reachesArchive(draftPeriodStart(draft)) : false;

  const choosePeriod = (value: string | null) => {
    if (!value) return;
    setDatesError(null);
    change({ period: value as ReportPeriodKind });
  };

  const submit = () => {
    if (draft.period === 'custom') {
      if (!draft.from || !draft.to) return setDatesError(T.datesRequired);
      if (daysInclusive(draft.from, draft.to) > meta.maxPeriodDays) return setDatesError(T.datesTooLong(meta.maxPeriodDays));
    }
    // Галочка, скрытая сменой периода (весь свежий), в URL не уходит; граница не пришла — остаётся как есть.
    onSubmit(searchFromDraft({ ...draft, archive: draft.archive && archiveReached !== false }, meta.defaultPeriod));
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Stack gap="md">
        {has('period') && (
          <Stack gap="sm">
            {compact ? (
              <Select label={T.period} data={PERIOD_OPTIONS} value={draft.period} onChange={choosePeriod} allowDeselect={false} />
            ) : (
              <SegmentedControl data={PERIOD_OPTIONS} value={draft.period} onChange={choosePeriod} w="fit-content" />
            )}
            {draft.period === 'custom' && (
              <DatePickerInput
                type="range"
                allowSingleDateInRange
                label={T.dates}
                placeholder={T.datesPlaceholder}
                description={T.datesHint(meta.maxPeriodDays)}
                inputWrapperOrder={['label', 'input', 'description', 'error']}
                leftSection={<IconCalendar size={16} />}
                valueFormat="DD.MM.YYYY"
                maxDate={today}
                maw={compact ? undefined : 360}
                error={datesError}
                value={[draft.from, draft.to]}
                onChange={([from, to]) => {
                  setDatesError(null);
                  change({ from, to });
                }}
              />
            )}
            {meta.archivable && (
              <ArchiveToggle
                reachesArchive={archiveReached}
                checked={draft.archive}
                onChange={(archive) => change({ archive })}
              />
            )}
          </Stack>
        )}

        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="sm">
          {has('departments') && (
            <Stack gap={8}>
              <DepartmentPicker
                label={T.departments}
                placeholder={T.any}
                value={draft.departments}
                onChange={(departments) => change({ departments })}
              />
              {draft.departments.length > 0 && (
                <Switch
                  label={T.includeNested}
                  checked={draft.includeNested}
                  onChange={(event) => change({ includeNested: event.currentTarget.checked })}
                />
              )}
            </Stack>
          )}
          {has('personas') && (
            <PersonaPicker
              label={T.personas}
              placeholder={T.personasPlaceholder}
              value={draft.personas}
              onChange={(personas) => change({ personas })}
            />
          )}
          {has('territories') && (
            <TerritoryPicker
              label={T.territories}
              description={T.territoriesHint}
              placeholder={T.any}
              value={draft.territories}
              onChange={(territories) => change({ territories })}
            />
          )}
          {has('devices') && (
            <DevicePicker label={T.devices} placeholder={T.any} value={draft.devices} onChange={(devices) => change({ devices })} />
          )}
          {has('threshold') && (
            <NumberInput
              label={T.threshold}
              min={0}
              max={REPORT_MAX_THRESHOLD_MINUTES}
              allowDecimal={false}
              allowNegative={false}
              clampBehavior="strict"
              value={draft.threshold}
              onChange={(value) => change({ threshold: typeof value === 'number' ? value : 0 })}
            />
          )}
        </SimpleGrid>

        <Group justify="flex-end">
          <Button type="submit" fullWidth={compact}>
            {T.run}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
