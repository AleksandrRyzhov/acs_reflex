import {
  normalizeCardNumber,
  normalizePlateNumber,
  normalizeSearchText,
  parseSearchDate,
  type PERSONA_STATUS_SEARCH_FIELDS,
  type PersonaSearchField,
} from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';

/**
 * Поля, которые ищутся по тексту. Статусные (срок доступа, фото) строит
 * PersonaFilterService: им нужны сегодняшняя дата и условия фильтра.
 */
export type TextSearchField = Exclude<PersonaSearchField, (typeof PERSONA_STATUS_SEARCH_FIELDS)[number]>;

/**
 * Условие поиска (шаг 59). При `field = 'any'` сотрудник попадает в выдачу,
 * если совпадает ФИО (каждое слово `q` входит в `searchName`) ИЛИ табельный
 * номер содержит `q` целиком, ИЛИ часть номера карты, ИЛИ часть автономера.
 * Остальные значения `field` сужают поиск до одного поля. Фильтр (шаг 63)
 * сюда не входит — он строится только PersonaFilterService и объединяется
 * с поиском в `list`.
 *
 * Одна функция на список и корзину удалённых (шаг 78): вторая копия поиска
 * разошлась бы с первой.
 *
 * `%`/`_` — спецсимволы Prisma `contains` (транслируется в `LIKE`),
 * экранируем их сами, иначе `q = '%'` находил бы любую непустую строку
 * вместо буквального символа (задание шага, «проверь тестом»).
 */
export function buildSearchWhere(q: string | undefined, field: TextSearchField = 'any'): Prisma.PersonaWhereInput {
  if (!q) return {};

  switch (field) {
    case 'lastName':
      return { lastName: { startsWith: namePattern(q), mode: 'insensitive' } };
    case 'firstName':
      return { firstName: { startsWith: namePattern(q), mode: 'insensitive' } };
    case 'middleName':
      return { middleName: { startsWith: namePattern(q), mode: 'insensitive' } };
    case 'personnelNumber':
      return personnelNumberMatch(q);
    case 'department':
      return { department: { name: { contains: namePattern(q), mode: 'insensitive' } } };
    case 'position':
      return { position: { name: { contains: namePattern(q), mode: 'insensitive' } } };
    case 'accessGroup':
      return { accessGroup: { name: { contains: namePattern(q), mode: 'insensitive' } } };
    case 'phone':
      return phoneMatch(q) ?? NOTHING;
    case 'createdAt':
      return createdAtMatch(q) ?? NOTHING;
    case 'cards':
      return cardMatch(q) ?? NOTHING;
    case 'plates':
      return plateMatch(q) ?? NOTHING;
    case 'any':
      return anyFieldMatch(q);
  }
}

/**
 * Телефон хранится как введён («+7 (916) 123-45-67»), а ищут его цифрами
 * («916123»). Между цифрами шаблона — `%`, чтобы пропустить пробелы, скобки
 * и дефисы. Цена — редкие лишние совпадения, когда цифры идут вразбивку;
 * в телефонах с ограниченным набором разделителей это почти не встречается.
 */
function phoneMatch(q: string): Prisma.PersonaWhereInput | null {
  const digits = q.replace(/\D/g, '');
  if (digits === '') return null;
  return { phone: { contains: digits.split('').join('%') } };
}

/** День, месяц или год создания записи — в поясе сервера, как и срок доступа. */
function createdAtMatch(q: string): Prisma.PersonaWhereInput | null {
  const range = parseSearchDate(q);
  if (!range) return null;
  const { from, to } = range;
  return {
    createdAt: {
      gte: new Date(from.year, from.month - 1, from.day),
      lt: new Date(to.year, to.month - 1, to.day),
    },
  };
}

/** Заведомо пустая выдача: `q` не может быть номером карты или автономером. */
const NOTHING: Prisma.PersonaWhereInput = { id: { in: [] } };

function anyFieldMatch(q: string): Prisma.PersonaWhereInput {
  const words = normalizeSearchText(q)
    .split(' ')
    .filter(Boolean)
    .map(escapeLike);
  const nameMatch: Prisma.PersonaWhereInput =
    words.length > 0 ? { AND: words.map((word) => ({ searchName: { contains: word } })) } : {};

  const matches: Prisma.PersonaWhereInput[] = [nameMatch, personnelNumberMatch(q)];

  const card = cardMatch(q);
  if (card) matches.push(card);
  const plate = plateMatch(q);
  if (plate) matches.push(plate);

  return { OR: matches };
}

function personnelNumberMatch(q: string): Prisma.PersonaWhereInput {
  return { personnelNumber: { contains: escapeLike(q), mode: 'insensitive' } };
}

/**
 * Часть номера карты (шаг 65) — только когда `q` без пробелов состоит
 * из цифр: номер карты других символов не содержит. Цифры не спецсимволы
 * LIKE — экранировать нечего.
 */
function cardMatch(q: string): Prisma.PersonaWhereInput | null {
  const digits = normalizeCardNumber(q);
  return /^\d+$/.test(digits) ? { cards: { some: { number: { contains: digits } } } } : null;
}

/**
 * Часть автономера (шаг 66) — в нормальной форме, поэтому кириллица
 * находит номер, введённый латиницей, и наоборот. Условие — только если
 * `q` вообще нормализуется как номер (≥ 3 символов, буквы из таблицы):
 * «Иванов» номером не станет, и лишнего подзапроса не будет. Нормальная форма —
 * только [A-Z0-9], экранировать для LIKE нечего.
 */
function plateMatch(q: string): Prisma.PersonaWhereInput | null {
  const plate = normalizePlateNumber(q);
  return plate !== null ? { plates: { some: { number: { contains: plate } } } } : null;
}

/**
 * Шаблон имени: части ФИО (начало) и названия подразделения, должности,
 * группы (вхождение). Имена хранятся как введены, с «ё», поэтому «е» и «ё» в `q` заменяются односимвольной маской LIKE `_`:
 * «Федоров» находит «Фёдорова», «Пётр» — «Петра». Лишние совпадения
 * (любая буква на месте «е») на начале имени практически не встречаются.
 */
function namePattern(q: string): string {
  return escapeLike(q.trim().replace(/\s+/g, ' ')).replace(/[еёЕЁ]/g, '_');
}

function escapeLike(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}
