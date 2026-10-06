import { NO_POSITION, type PersonaFilter, type PhotoFilterStatus, type ValidityStatus } from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';
import { toDbDate } from '../../common/time/date-only';

/**
 * PersonaFilter → условие Prisma (шаг 63). Чистая функция: всё, что
 * требует БД или часов (раскрытие поддерева, «сегодня»), приходит
 * в `resolved` готовым — см. PersonaFilterService.toWhere, единственного
 * её вызывающего.
 *
 * `resolved.departmentIds` — подразделения, уже раскрытые с вложенными;
 * если не переданы, берутся `filter.departments.ids` как есть (фильтр
 * без вложенных).
 *
 * Условие `deletedAt: null` здесь не ставится — его добавляет репозиторий.
 */
export function buildPersonaFilterWhere(
  filter: PersonaFilter,
  resolved: {
    departmentIds?: readonly string[];
    today: string;
  },
): Prisma.PersonaWhereInput {
  const parts: Prisma.PersonaWhereInput[] = [];

  // departmentId и accessGroupId — NOT NULL: ловушки NOT IN с NULL нет.
  if (filter.departments) {
    const ids = [...(resolved.departmentIds ?? filter.departments.ids)];
    parts.push({ departmentId: filter.departments.mode === 'include' ? { in: ids } : { notIn: ids } });
  }

  if (filter.accessGroups) {
    const ids = filter.accessGroups.ids;
    parts.push({ accessGroupId: filter.accessGroups.mode === 'include' ? { in: ids } : { notIn: ids } });
  }

  if (filter.positions) {
    parts.push(positionCondition(filter.positions));
  }

  if (filter.validity) {
    const today = toDbDate(resolved.today);
    parts.push({ OR: filter.validity.map((status) => validityCondition(status, today)) });
  }

  if (filter.photo) {
    parts.push({ OR: filter.photo.map(photoCondition) });
  }

  return parts.length > 0 ? { AND: parts } : {};
}

/**
 * position_id — единственная nullable-колонка среди измерений. В SQL
 * `position_id NOT IN (…)` для NULL даёт NULL, и строка выпадает, а
 * «должность — не охранник» обязана включать и тех, у кого должности
 * нет. Поэтому NULL в каждом режиме обрабатывается явно.
 */
function positionCondition(positions: NonNullable<PersonaFilter['positions']>): Prisma.PersonaWhereInput {
  const withNone = positions.ids.includes(NO_POSITION);
  const ids = positions.ids.filter((id) => id !== NO_POSITION);

  if (positions.mode === 'include') {
    if (!withNone) return { positionId: { in: ids } };
    if (ids.length === 0) return { positionId: null };
    return { OR: [{ positionId: { in: ids } }, { positionId: null }] };
  }

  if (!withNone) return { OR: [{ positionId: { notIn: ids } }, { positionId: null }] };
  if (ids.length === 0) return { positionId: { not: null } };
  return { AND: [{ positionId: { not: null } }, { positionId: { notIn: ids } }] };
}

/**
 * Статус срока на дату `today` — обязан совпадать с validityStatus из
 * shared (клиент рисует значок по ней). Бессрочная сторона (NULL)
 * пропускается явно: бессрочный сотрудник — active.
 *
 * pending и expired не пересекаются: CHECK valid_from <= valid_until
 * не даёт строке быть одновременно «ещё не начался» и «уже истёк»,
 * поэтому приоритет pending в validityStatus здесь повторять не нужно.
 */
function validityCondition(status: ValidityStatus, today: Date): Prisma.PersonaWhereInput {
  switch (status) {
    case 'active':
      return {
        AND: [
          { OR: [{ validFrom: null }, { validFrom: { lte: today } }] },
          { OR: [{ validUntil: null }, { validUntil: { gte: today } }] },
        ],
      };
    case 'pending':
      return { validFrom: { gt: today } };
    case 'expired':
      return { validUntil: { lt: today } };
  }
}

/**
 * Фото и приговор терминала: `none` — строки фото нет вовсе, иначе — её
 * `terminal_verdict`. «Не подходит» — ещё и фото, удалённое после отказа
 * терминала: новое загрузить надо и этим.
 */
function photoCondition(status: PhotoFilterStatus): Prisma.PersonaWhereInput {
  if (status === 'none') return { photo: { is: null } };
  if (status === 'rejected') {
    return { OR: [{ photo: { is: { terminalVerdict: 'rejected' } } }, { photoDiscard: { isNot: null } }] };
  }
  return { photo: { is: { terminalVerdict: status } } };
}
