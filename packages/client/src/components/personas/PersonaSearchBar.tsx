import { Select, TextInput } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
  PERSONA_SEARCH_FIELDS,
  PERSONA_STATUS_SEARCH_FIELDS,
  PHOTO_FILTER_STATUSES,
  UI_MESSAGES,
  VALIDITY_STATUSES,
  normalizeCardNumber,
  parseSearchDate,
  type PersonaSearchField,
} from '@reflex/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { IconSearch } from '../icons';

const T = UI_MESSAGES.personas;

/**
 * Пауза после последнего нажатия, прежде чем текст поиска уйдёт на сервер:
 * фамилию набирают без остановок, и запрос на каждую букву был бы лишним.
 * Enter отправляет сразу, не дожидаясь паузы.
 */
const SEARCH_DEBOUNCE_MS = 400;

/** Ширина выбора поля справа: влезает самое длинное название — «Группа доступа». */
const FIELD_PICKER_WIDTH = 156;
const CLEAR_BUTTON_WIDTH = 28;

const FIELD_OPTIONS = PERSONA_SEARCH_FIELDS.map((field) => ({ value: field, label: T.searchField[field] }));

const STATUS_OPTIONS: Record<(typeof PERSONA_STATUS_SEARCH_FIELDS)[number], Array<{ value: string; label: string }>> = {
  validity: VALIDITY_STATUSES.map((status) => ({ value: status, label: T.searchValidity[status] })),
  photo: PHOTO_FILTER_STATUSES.map((status) => ({ value: status, label: T.searchPhoto[status] })),
};

function isStatusField(field: PersonaSearchField): field is (typeof PERSONA_STATUS_SEARCH_FIELDS)[number] {
  return (PERSONA_STATUS_SEARCH_FIELDS as readonly string[]).includes(field);
}

/**
 * Стоит ли текст запроса. Недописанная дата «03.1» или буквы в номере
 * карты заведомо ничего не найдут — запрос не уходит, список остаётся
 * прежним, пока строка не станет осмысленной. Пустая строка — всегда
 * запрос: это «сбросить поиск».
 */
function isWorthSearching(field: PersonaSearchField, q: string): boolean {
  if (q === '') return true;
  switch (field) {
    case 'createdAt':
      return parseSearchDate(q) !== null;
    case 'cards':
      return /^\d+$/.test(normalizeCardNumber(q));
    case 'phone':
      return /\d/.test(q);
    default:
      return true;
  }
}

interface PersonaSearchBarProps {
  field: PersonaSearchField;
  /** Текущий поиск из URL. */
  q: string | undefined;
  onSearch: (q: string) => void;
  /** Смена поля; `q` — что искать в новом поле (текст переносится, статус — нет). */
  onFieldChange: (field: PersonaSearchField, q: string) => void;
}

/**
 * Строка поиска над списком сотрудников: что искать — слева, по какому
 * полю — справа. Поля — те же колонки, что в меню «Колонки» (общий
 * перечень PERSONA_COLUMN_IDS), только ФИО разложено на части.
 */
export function PersonaSearchBar({ field, q, onSearch, onFieldChange }: PersonaSearchBarProps) {
  const fieldPicker = (
    <Select
      variant="unstyled"
      aria-label={T.searchFieldLabel}
      data={FIELD_OPTIONS}
      value={field}
      onChange={(value) => {
        if (!value) return;
        const next = value as PersonaSearchField;
        // Текст между текстовыми полями переносится («Иванов» из фамилии в отчество),
        // а статус и текст друг в друга не переводятся — поиск сбрасывается.
        const keep = isStatusField(next) === isStatusField(field) && !isStatusField(next) ? (q ?? '') : '';
        onFieldChange(next, keep);
      }}
      allowDeselect={false}
      // Своя ширина стрелки: иначе Select наследует от строки поиска
      // отступ под всю правую секцию, и текст уходит за край.
      rightSectionWidth={28}
      maxDropdownHeight={400}
      comboboxProps={{ position: 'bottom-end', width: 200 }}
      className="rx-search-field"
    />
  );

  return isStatusField(field) ? (
    <StatusSearch key={field} field={field} q={q} onSearch={onSearch} fieldPicker={fieldPicker} />
  ) : (
    <TextSearch key={field} field={field} q={q} onSearch={onSearch} fieldPicker={fieldPicker} />
  );
}

interface SearchInputProps<F extends PersonaSearchField> {
  field: F;
  q: string | undefined;
  onSearch: (q: string) => void;
  fieldPicker: ReactNode;
}

const sharedInputProps = {
  leftSection: <IconSearch size={16} />,
  rightSectionWidth: FIELD_PICKER_WIDTH,
  // Клики по выбору поля должны доходить до него, а не до поля ввода.
  rightSectionPointerEvents: 'all' as const,
  w: { base: '100%', sm: 480 },
};

function TextSearch({ field, q, onSearch, fieldPicker }: SearchInputProps<PersonaSearchField>) {
  // Поле ввода — своё состояние с паузой; в URL уходит только отложенное
  // и обрезанное значение: пробел в конце не порождает нового запроса.
  // Синхронизация с URL — чтобы «Назад» браузера вернул прежний текст.
  const [value, setValue] = useState(q ?? '');
  const [debounced] = useDebouncedValue(value.trim(), SEARCH_DEBOUNCE_MS);

  useEffect(() => {
    setValue(q ?? '');
  }, [q]);

  function apply(next: string) {
    if (next === (q ?? '') || !isWorthSearching(field, next)) return;
    onSearch(next);
  }

  useEffect(() => {
    apply(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  return (
    <TextInput
      {...sharedInputProps}
      placeholder={T.searchFieldPlaceholder[field]}
      inputMode={field === 'cards' || field === 'phone' || field === 'createdAt' ? 'numeric' : undefined}
      value={value}
      onChange={(event) => setValue(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') apply(value.trim());
      }}
      rightSection={fieldPicker}
    />
  );
}

function StatusSearch({
  field,
  q,
  onSearch,
  fieldPicker,
}: SearchInputProps<(typeof PERSONA_STATUS_SEARCH_FIELDS)[number]>) {
  const options = STATUS_OPTIONS[field];
  // Выбор — уже законченное действие: применяется сразу, без паузы.
  return (
    <Select
      {...sharedInputProps}
      placeholder={T.searchFieldPlaceholder[field]}
      data={options}
      value={options.some((option) => option.value === q) ? (q ?? null) : null}
      onChange={(value) => onSearch(value ?? '')}
      clearable
      // Крестик очистки встаёт рядом с выбором поля — место и под него.
      rightSectionWidth={q ? FIELD_PICKER_WIDTH + CLEAR_BUTTON_WIDTH : FIELD_PICKER_WIDTH}
      rightSection={fieldPicker}
    />
  );
}
