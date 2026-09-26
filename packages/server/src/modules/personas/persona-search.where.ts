import { normalizeCardNumber, normalizePlateNumber, normalizeSearchText } from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';

/**
 * Условие поиска (шаг 59): сотрудник попадает в выдачу, если совпадает
 * ФИО (каждое слово `q` входит в `searchName`) ИЛИ табельный номер
 * содержит `q` целиком. Фильтр (шаг 63) сюда не входит — он строится
 * только PersonaFilterService и объединяется с поиском в `list`.
 *
 * Одна функция на список и корзину удалённых (шаг 78): вторая копия поиска
 * разошлась бы с первой.
 *
 * `%`/`_` — спецсимволы Prisma `contains` (транслируется в `LIKE`),
 * экранируем их сами, иначе `q = '%'` находил бы любую непустую строку
 * вместо буквального символа (задание шага, «проверь тестом»).
 */
export function buildSearchWhere(q: string | undefined): Prisma.PersonaWhereInput {
  if (!q) return {};

  const words = normalizeSearchText(q)
    .split(' ')
    .filter(Boolean)
    .map(escapeLike);
  const nameMatch: Prisma.PersonaWhereInput =
    words.length > 0 ? { AND: words.map((word) => ({ searchName: { contains: word } })) } : {};

  const matches: Prisma.PersonaWhereInput[] = [
    nameMatch,
    { personnelNumber: { contains: escapeLike(q), mode: 'insensitive' } },
  ];

  // Часть номера карты (шаг 65) — только когда `q` без пробелов состоит
  // из цифр: номер карты других символов не содержит. Цифры не спецсимволы
  // LIKE — экранировать нечего.
  const digits = normalizeCardNumber(q);
  if (/^\d+$/.test(digits)) {
    matches.push({ cards: { some: { number: { contains: digits } } } });
  }

  // Часть автономера (шаг 66) — в нормальной форме, поэтому кириллица
  // находит номер, введённый латиницей, и наоборот. Условие — только если
  // `q` вообще нормализуется как номер (≥ 3 символов, буквы из таблицы):
  // «Иванов» номером не станет, и лишнего подзапроса не будет. Нормальная форма —
  // только [A-Z0-9], экранировать для LIKE нечего.
  const plate = normalizePlateNumber(q);
  if (plate !== null) {
    matches.push({ plates: { some: { number: { contains: plate } } } });
  }

  return { OR: matches };
}

function escapeLike(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}
