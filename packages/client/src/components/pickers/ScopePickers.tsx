import { MultiSelect } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQueries, useQuery } from '@tanstack/react-query';
import { UI_MESSAGES } from '@reflex/shared';
import { useMemo, useState } from 'react';
import { departmentsApi } from '../../api/departments';
import { devicesApi } from '../../api/devices';
import { intercomNumbersApi } from '../../api/intercom-numbers';
import { personasApi } from '../../api/personas';
import { territoriesApi } from '../../api/territories';
import { usePermission } from '../../hooks/usePermission';
import { queryKeys } from '../../lib/query-keys';
import { departmentOptions, renderDepartmentOption } from '../departments/department-options';

/*
 * Поля выбора области — общие для фильтра журнала и параметров отчётов
 * (шаг 144): значения — массив id (у зон — номера строками), подписи и
 * подсказки задаёт экран. Нет права на справочник — поля нет: выпадающий
 * список, который всегда пуст, был бы молчаливым тупиком.
 */

export interface PickerProps {
  value: string[];
  onChange: (ids: string[]) => void;
  label: string;
  description?: string;
  /** Подсказка в пустом поле; выбрано хоть что-то — не показывается. */
  placeholder?: string;
}

/** Справочники полей — под своими правами. */
export function useDeviceOptions() {
  const allowed = usePermission('devices.view');
  const devices = useQuery({ queryKey: queryKeys.devices.all, queryFn: devicesApi.list, enabled: allowed });
  const options = useMemo(() => (devices.data ?? []).map((device) => ({ value: device.id, label: device.name })), [devices.data]);
  return { allowed, options };
}

export function useDepartmentOptions() {
  const allowed = usePermission('departments.view');
  const departments = useQuery({ queryKey: queryKeys.departments.all, queryFn: departmentsApi.list, enabled: allowed });
  const options = useMemo(() => (departments.data ? departmentOptions(departments.data) : []), [departments.data]);
  return { allowed, options };
}

/** Зоны — нескрытые; номер приходит числом, значение `MultiSelect` — строка. */
export function useTerritoryOptions() {
  const allowed = usePermission('territories.view');
  const territories = useQuery({ queryKey: queryKeys.territories.all, queryFn: () => territoriesApi.list(), enabled: allowed });
  const options = useMemo(
    () => (territories.data ?? []).map((territory) => ({ value: String(territory.id), label: territory.name })),
    [territories.data],
  );
  return { allowed, options };
}

/**
 * ФИО выбранных сотрудников — из карточек: в ссылке только id (ответ
 * обычно уже в кэше). Пока карточка грузится — id.
 */
export function usePersonaNames(ids: readonly string[]) {
  const allowed = usePermission('personas.view');
  const details = useQueries({
    queries: ids.map((id) => ({
      queryKey: queryKeys.personas.detail(id),
      queryFn: () => personasApi.get(id),
      enabled: allowed,
    })),
  });
  return { allowed, names: ids.map((id, index) => details[index]?.data?.fio ?? id) };
}

export function DevicePicker({ value, onChange, label, description, placeholder }: PickerProps) {
  const { allowed, options } = useDeviceOptions();
  if (!allowed) return null;

  return (
    <MultiSelect
      label={label}
      description={description}
      inputWrapperOrder={description ? ['label', 'input', 'description'] : undefined}
      placeholder={value.length ? undefined : placeholder}
      data={options}
      value={value}
      onChange={onChange}
      searchable
      clearable
    />
  );
}

export function DepartmentPicker({ value, onChange, label, description, placeholder }: PickerProps) {
  const { allowed, options } = useDepartmentOptions();
  if (!allowed) return null;

  return (
    <MultiSelect
      label={label}
      description={description}
      inputWrapperOrder={['label', 'input', 'description']}
      placeholder={value.length ? undefined : placeholder}
      data={options}
      value={value}
      onChange={onChange}
      searchable
      clearable
      renderOption={renderDepartmentOption}
    />
  );
}

/** Зона — откуда или куда. */
/** Номера домофона (шаг 180). `own` — номера самого правила: удалённый из справочника не теряет подпись. */
export function IntercomNumberPicker({
  value,
  onChange,
  label,
  description,
  placeholder,
  own,
}: PickerProps & { own: readonly { id: string; number: string; name: string }[] }) {
  const allowed = usePermission('intercom.use');
  const numbers = useQuery({ queryKey: queryKeys.intercom.numberOptions, queryFn: intercomNumbersApi.options, enabled: allowed });
  const options = useMemo(() => {
    const byId = new Map([...own, ...(numbers.data ?? [])].map((item) => [item.id, item]));
    return [...byId.values()].map((item) => ({
      value: item.id,
      label: UI_MESSAGES.notifications.rules.numberOption(item.number, item.name),
    }));
  }, [numbers.data, own]);
  if (!allowed) return null;

  return (
    <MultiSelect
      label={label}
      description={description}
      inputWrapperOrder={['label', 'input', 'description']}
      placeholder={value.length ? undefined : placeholder}
      data={options}
      value={value}
      onChange={onChange}
      searchable
      clearable
    />
  );
}

export function TerritoryPicker({ value, onChange, label, description, placeholder }: PickerProps) {
  const { allowed, options } = useTerritoryOptions();
  if (!allowed) return null;

  return (
    <MultiSelect
      label={label}
      description={description}
      inputWrapperOrder={['label', 'input', 'description']}
      placeholder={value.length ? undefined : placeholder}
      data={options}
      value={value}
      onChange={onChange}
      searchable
      clearable
    />
  );
}

/**
 * Сотрудники ищутся на сервере по мере ввода: всех (тысячи) в выпадающий
 * список не загрузить. Подписи выбранных — из найденного или из карточки.
 */
export function PersonaPicker({ value, onChange, label, description, placeholder }: PickerProps) {
  const [query, setQuery] = useState('');
  const [q] = useDebouncedValue(query.trim(), 300);
  const { allowed, names } = usePersonaNames(value);
  const params = { q, page: 1, pageSize: 25 };
  const found = useQuery({
    queryKey: queryKeys.personas.list(params),
    queryFn: () => personasApi.list(params),
    enabled: allowed && q.length > 0,
  });
  if (!allowed) return null;

  const options = new Map<string, { value: string; label: string }>();
  value.forEach((id, index) => options.set(id, { value: id, label: names[index]! }));
  for (const persona of found.data?.items ?? []) {
    if (!options.has(persona.id)) options.set(persona.id, { value: persona.id, label: persona.fio });
  }

  return (
    <MultiSelect
      label={label}
      description={description}
      inputWrapperOrder={description ? ['label', 'input', 'description'] : undefined}
      placeholder={value.length ? undefined : placeholder}
      data={[...options.values()]}
      value={value}
      onChange={onChange}
      searchable
      searchValue={query}
      onSearchChange={setQuery}
      // Поиск уже сделал сервер (ФИО, табельный номер) — не фильтровать его выдачу повторно по подписи.
      filter={({ options: all }) => all}
      clearable
    />
  );
}
