import { Anchor, Avatar, Badge, Group, Text } from '@mantine/core';
import {
  UI_MESSAGES,
  localDateString,
  validityStatus,
  type PersonaListItem,
  type PersonaSort,
  type ValidityRange,
} from '@reflex/shared';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { formatDateOnly } from '../../lib/format';
import { PhotoVerdictCorner } from './card/PhotoVerdict';

export type PersonaColumnId =
  | 'fio'
  | 'personnelNumber'
  | 'department'
  | 'position'
  | 'accessGroup'
  | 'validity'
  | 'phone'
  | 'createdAt'
  | 'cards'
  | 'plates'
  | 'photo';

export interface PersonaColumn {
  id: PersonaColumnId;
  label: string;
  /** Задано, если колонку можно сортировать — значение уходит в query-параметр `sort`. */
  sort?: PersonaSort;
  render: (item: PersonaListItem) => ReactNode;
  /** Видимость колонки по умолчанию, пока оператор не настроил список сам (шаг 61). */
  defaultVisible: boolean;
  /** Колонку нельзя скрыть — ФИО, без которого строка непонятна. */
  required?: true;
}

const EMPTY_VALUE = '—';

/**
 * Значок статуса срока доступа — только для недействующих, чтобы не рябило у
 * большинства строк (см. задание шага 60). Общий для списка и шапки карточки
 * (шаг 70): статус в обоих местах считается одинаково.
 */
export function ValidityBadge({ range }: { range: ValidityRange }) {
  const status = validityStatus(range, localDateString(new Date()));
  if (status === 'expired') return <Badge color="red">{UI_MESSAGES.personas.validityExpired}</Badge>;
  if (status === 'pending') return <Badge color="yellow">{UI_MESSAGES.personas.validityPending}</Badge>;
  return null;
}

/**
 * Описание колонок списка сотрудников (шаг 60). Видимость управляется
 * шагом 61 (`useColumnVisibility`) — по умолчанию видимы ФИО, табельный
 * номер, подразделение, должность, группа доступа и срок доступа; телефон
 * и дата создания скрыты, пока оператор не включит их сам.
 */
export const PERSONA_COLUMNS: PersonaColumn[] = [
  {
    id: 'fio',
    label: UI_MESSAGES.personas.columnFio,
    sort: 'fio',
    // Ссылка, а не просто текст: карточку можно открыть в новой вкладке средней
    // кнопкой (шаг 69). Клик по всей строке обрабатывает список; здесь его
    // останавливаем, иначе переход сработал бы дважды.
    render: (item) => (
      <Anchor
        // renderRoot, а не component={Link}: полиморфный component теряет типы params маршрута.
        renderRoot={(props) => <Link {...props} to="/personas/$personaId" params={{ personaId: item.id }} />}
        onClick={(event) => event.stopPropagation()}
      >
        {item.fio}
      </Anchor>
    ),
    defaultVisible: true,
    required: true,
  },
  {
    id: 'personnelNumber',
    label: UI_MESSAGES.personas.columnPersonnelNumber,
    sort: 'personnelNumber',
    render: (item) => item.personnelNumber ?? EMPTY_VALUE,
    defaultVisible: true,
  },
  {
    id: 'department',
    label: UI_MESSAGES.personas.columnDepartment,
    sort: 'department',
    render: (item) => item.department.name,
    defaultVisible: true,
  },
  {
    id: 'position',
    label: UI_MESSAGES.personas.columnPosition,
    sort: 'position',
    render: (item) => item.position?.name ?? EMPTY_VALUE,
    defaultVisible: true,
  },
  {
    id: 'accessGroup',
    label: UI_MESSAGES.personas.columnAccessGroup,
    sort: 'accessGroup',
    render: (item) => item.accessGroup.name,
    defaultVisible: true,
  },
  {
    id: 'validity',
    label: UI_MESSAGES.personas.columnValidity,
    sort: 'validUntil',
    render: (item) => {
      const from = item.validFrom !== null ? formatDateOnly(item.validFrom) : null;
      const until = item.validUntil !== null ? formatDateOnly(item.validUntil) : null;
      return (
        <Group gap="xs" wrap="nowrap">
          <Text size="sm">{UI_MESSAGES.personas.validityRange(from, until)}</Text>
          <ValidityBadge range={item} />
        </Group>
      );
    },
    defaultVisible: true,
  },
  {
    id: 'phone',
    label: UI_MESSAGES.personas.columnPhone,
    render: (item) => item.phone ?? EMPTY_VALUE,
    defaultVisible: false,
  },
  {
    id: 'createdAt',
    label: UI_MESSAGES.personas.columnCreatedAt,
    sort: 'createdAt',
    render: (item) => new Date(item.createdAt).toLocaleDateString('ru-RU'),
    defaultVisible: false,
  },
  {
    id: 'cards',
    label: UI_MESSAGES.personas.columnCards,
    render: (item) => (item.cardNumbers.length > 0 ? <Text size="sm" ff="monospace">{item.cardNumbers.join(', ')}</Text> : EMPTY_VALUE),
    defaultVisible: true,
  },
  {
    id: 'plates',
    label: UI_MESSAGES.personas.columnPlates,
    render: (item) => (item.plateNumbers.length > 0 ? item.plateNumbers.join(', ') : EMPTY_VALUE),
    defaultVisible: true,
  },
  {
    id: 'photo',
    label: UI_MESSAGES.personas.columnPhoto,
    // Без фото Avatar показывает инициалы. Скрыта по умолчанию: 50 превью
    // на странице — 50 запросов к Pi на каждую смену страницы.
    // Значок в углу — подошло ли фото терминалу (не проверенное — без значка).
    render: (item) => (
      <PhotoVerdictCorner verdict={item.photoVerdict} size={14}>
        <Avatar src={item.photoThumbUrl} name={item.fio} color="initials" size="md" />
      </PhotoVerdictCorner>
    ),
    defaultVisible: false,
  },
];
