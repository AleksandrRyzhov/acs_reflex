import { Chip, Group, MultiSelect, SegmentedControl, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { DatePickerInput, TimeInput } from '@mantine/dates';
import {
  EVENT_KIND_CATEGORIES,
  ACS_JOURNAL_TYPES,
  EVENT_CATALOG,
  EVENT_GROUPS,
  UI_MESSAGES,
  acsCategoryOf,
  isAcsJournalType,
  journalEventTypes,
  type JournalType,
} from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { usersApi } from '../../api/users';
import { useFeatures } from '../../hooks/useFeature';
import { usePermission, usePermissions } from '../../hooks/usePermission';
import { isFeatureOn, journalTypeFeature } from '../../lib/features';
import { queryKeys } from '../../lib/query-keys';
import { DepartmentPicker, DevicePicker, PersonaPicker, TerritoryPicker } from '../pickers/ScopePickers';
import { IconCalendar, IconClock, IconSearch } from '../icons';
import {
  JOURNAL_PERIODS,
  joinList,
  periodBounds,
  splitList,
  splitTerritories,
  splitTypes,
  toLocalValue,
  type JournalPeriod,
  type JournalSearch,
} from './journal-search';

const T = UI_MESSAGES.journal;

/** Поля страницы фильтра журнала (`pages/journalFilter.tsx`): каждое — значение из URL и его замена. */
interface FieldProps {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}

export const PERIOD_LABELS: Record<JournalPeriod, string> = {
  day: T.periodDay,
  today: T.periodToday,
  yesterday: T.periodYesterday,
  week: T.periodWeek,
  month: T.periodMonth,
  custom: T.periodCustom,
};

const DEFAULT_TIME_FROM = '00:00';
const DEFAULT_TIME_TO = '23:59';

/**
 * Период: готовые варианты плашками, свой — днями в календаре и временем
 * начала и конца. Переход к своему периоду начинает его с границ
 * выбранного варианта — «вчера» правится до «вчера с 8 утра», а не
 * набирается заново.
 */
export function PeriodFilter({
  search,
  onChange,
}: {
  search: JournalSearch;
  onChange: (patch: Pick<JournalSearch, 'period' | 'from' | 'to'>) => void;
}) {
  const period = search.period ?? 'day';
  const fromDate = search.from?.slice(0, 10) ?? null;
  const toDate = search.to?.slice(0, 10) ?? null;
  const fromTime = search.from?.slice(11) ?? DEFAULT_TIME_FROM;
  const toTime = search.to?.slice(11) ?? DEFAULT_TIME_TO;
  const today = toLocalValue(new Date()).slice(0, 10);

  const choose = (value: string) => {
    const next = value as JournalPeriod;
    if (next !== 'custom') return onChange({ period: next === 'day' ? undefined : next, from: undefined, to: undefined });
    const now = Date.now();
    const bounds = periodBounds(search, now);
    const from = bounds.from ?? new Date(now - 24 * 3_600_000);
    onChange({
      period: 'custom',
      from: toLocalValue(from),
      to: bounds.to ? toLocalValue(bounds.to) : `${today}T${DEFAULT_TIME_TO}`,
    });
  };

  return (
    <Stack gap="sm">
      <Chip.Group value={period} onChange={(value) => choose(value as string)}>
        <Group gap="xs">
          {JOURNAL_PERIODS.map((value) => (
            <Chip key={value} value={value} variant="outline">
              {PERIOD_LABELS[value]}
            </Chip>
          ))}
        </Group>
      </Chip.Group>

      {period === 'custom' && (
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <DatePickerInput
            type="range"
            allowSingleDateInRange
            label={T.filterDates}
            placeholder={T.filterDatesPlaceholder}
            description={T.filterDatesHint}
            inputWrapperOrder={['label', 'input', 'description']}
            leftSection={<IconCalendar size={16} />}
            valueFormat="DD.MM.YYYY"
            maxDate={today}
            clearable
            value={[fromDate, toDate]}
            onChange={([start, end]) =>
              onChange({
                period: 'custom',
                from: start ? `${start}T${fromTime}` : undefined,
                to: end ? `${end}T${toTime}` : undefined,
              })
            }
          />
          <TimeInput
            label={T.filterTimeFrom}
            leftSection={<IconClock size={16} />}
            disabled={!fromDate}
            value={fromTime}
            onChange={(event) =>
              fromDate && onChange({ period: 'custom', from: `${fromDate}T${event.currentTarget.value || DEFAULT_TIME_FROM}`, to: search.to })
            }
          />
          <TimeInput
            label={T.filterTimeTo}
            leftSection={<IconClock size={16} />}
            disabled={!toDate}
            value={toTime}
            onChange={(event) =>
              toDate && onChange({ period: 'custom', from: search.from, to: `${toDate}T${event.currentTarget.value || DEFAULT_TIME_TO}` })
            }
          />
        </SimpleGrid>
      )}
    </Stack>
  );
}

export function SearchFilter({ value, onChange }: FieldProps) {
  return (
    <TextInput
      label={T.search}
      placeholder={T.searchPlaceholder}
      leftSection={<IconSearch size={16} />}
      maxLength={100}
      value={value ?? ''}
      onChange={(event) => onChange(event.currentTarget.value || undefined)}
    />
  );
}


/** Название типа журнала: категория события терминала или тип аудита из каталога. */
export function journalTypeLabel(type: JournalType): string {
  return isAcsJournalType(type) ? EVENT_KIND_CATEGORIES[acsCategoryOf(type)] : EVENT_CATALOG[type].title;
}

/**
 * Тип события: категории событий терминала первой группой, затем типы
 * аудита по группам каталога — только видимые оператору (их право,
 * `journalEventTypes`): тип, по которому сервер всё равно вернёт пусто, был
 * бы молчаливым тупиком. Типы выключенной функции (ADR-0052) не предлагаются,
 * кроме уже выбранных в адресе: выбор не пропадает молча.
 */
export function TypeFilter({ value, onChange }: FieldProps) {
  const permissions = usePermissions();
  const features = useFeatures();
  const selected = splitTypes(value);
  const selectedKey = selected.join(',');
  const options = useMemo(() => {
    const offered = (type: JournalType) => isFeatureOn(journalTypeFeature(type), features) || selected.includes(type);
    const groups = new Map<string, { value: string; label: string }[]>();
    groups.set(
      T.typeGroupAccess,
      ACS_JOURNAL_TYPES.filter(offered).map((type) => ({ value: type, label: journalTypeLabel(type) })),
    );
    for (const type of journalEventTypes(permissions).filter(offered)) {
      const title = EVENT_GROUPS[EVENT_CATALOG[type].group];
      groups.set(title, [...(groups.get(title) ?? []), { value: type, label: journalTypeLabel(type) }]);
    }
    return [...groups.entries()].map(([group, items]) => ({ group, items }));
    // selected — новый массив на каждую отрисовку; по существу меняется только selectedKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permissions, features, selectedKey]);

  return (
    <MultiSelect
      label={T.filterTypes}
      placeholder={selected.length ? undefined : T.filterTypesPlaceholder}
      data={options}
      value={selected}
      onChange={(types) => onChange(joinList(types))}
      searchable
      clearable
    />
  );
}

/** Операторы — пользователи системы; список под `users.view`, как и их действия в журнале. */
export function useActorOptions() {
  const allowed = usePermission('users.view');
  const users = useQuery({ queryKey: queryKeys.users.all, queryFn: usersApi.list, enabled: allowed });
  const options = useMemo(
    () => (users.data ?? []).map((user) => ({ value: user.id, label: `${user.displayName} (${user.login})` })),
    [users.data],
  );
  return { allowed, options };
}

/* Поля области — общие с отчётами (`components/pickers`); здесь — подписи журнала и значение-строка URL. */

export function DeviceFilter({ value, onChange }: FieldProps) {
  return (
    <DevicePicker
      label={T.filterDevices}
      placeholder={T.filterAny}
      value={splitList(value)}
      onChange={(ids) => onChange(joinList(ids))}
    />
  );
}

export function DepartmentFilter({ value, onChange }: FieldProps) {
  return (
    <DepartmentPicker
      label={T.filterDepartments}
      description={T.filterDepartmentsHint}
      placeholder={T.filterAny}
      value={splitList(value)}
      onChange={(ids) => onChange(joinList(ids))}
    />
  );
}

/** Зона — откуда или куда; у записи аудита «где» нет, и сервер их при этом фильтре не отдаёт. */
export function TerritoryFilter({ value, onChange }: FieldProps) {
  return (
    <TerritoryPicker
      label={T.filterTerritories}
      description={T.filterTerritoriesHint}
      placeholder={T.filterAny}
      value={splitTerritories(value)}
      onChange={(ids) => onChange(joinList(ids))}
    />
  );
}

export function ActorFilter({ value, onChange }: FieldProps) {
  const { allowed, options } = useActorOptions();
  if (!allowed) return null;

  const selected = splitList(value);
  return (
    <MultiSelect
      label={T.filterActors}
      description={T.filterActorsHint}
      inputWrapperOrder={['label', 'input', 'description']}
      placeholder={selected.length ? undefined : T.filterAny}
      data={options}
      value={selected}
      onChange={(ids) => onChange(joinList(ids))}
      searchable
      clearable
    />
  );
}

export function PersonaFilter({ value, onChange }: FieldProps) {
  return (
    <PersonaPicker
      label={T.filterPersonas}
      placeholder={T.filterPersonasPlaceholder}
      value={splitList(value)}
      onChange={(ids) => onChange(joinList(ids))}
    />
  );
}
