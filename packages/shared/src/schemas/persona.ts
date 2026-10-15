import { z } from 'zod';
import { assemblePersonaFilter, personaFilterQueryShape } from '../personas/filter';
import { VALIDITY_MAX_DATE, VALIDITY_MIN_DATE } from '../personas/validity';
import { entityIdSchema } from './common';
import type { PersonaCardInfo } from './persona-card';
import type { PersonaPhotoInfo, PhotoDiscardInfo, PhotoTerminalVerdict } from './persona-photo';
import type { PersonaPlateInfo } from './persona-plate';

const namePart = (required: string) =>
  z
    .string()
    .trim()
    .min(1, required)
    .max(100, 'Не длиннее 100 символов')
    .regex(/^[\p{L}\s'’-]+$/u, 'Допустимы буквы, пробел, дефис и апостроф');

/** Необязательная часть ФИО: пустая строка/только пробелы → null, иначе те же правила, что у обязательных частей. */
const optionalNamePart = z
  .string()
  .trim()
  .max(100, 'Не длиннее 100 символов')
  .regex(/^[\p{L}\s'’-]*$/u, 'Допустимы буквы, пробел, дефис и апостроф')
  .nullish()
  .transform((value) => value || null);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Не длиннее ${max} символов`)
    .nullish()
    .transform((value) => value || null);

/** Телефон: цифры, пробел и +()- — набор символов, которым терминалы и операторы реально пользуются. */
const optionalPhone = z
  .string()
  .trim()
  .max(32, 'Не длиннее 32 символов')
  .regex(/^[\d\s+()-]*$/, 'Допустимы цифры, пробел и + ( ) -')
  .nullish()
  .transform((value) => value || null);

/** E-mail: одна «@» и точка в домене — без претензий на RFC 5322, только от опечаток. */
const optionalEmail = z
  .string()
  .trim()
  .max(254, 'Не длиннее 254 символов')
  .regex(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Некорректный e-mail')
  .nullish()
  .transform((value) => value || null);

/**
 * Ник Telegram. Принимает «@ivanov», «ivanov» и ссылку «t.me/ivanov» —
 * хранится без «@» и ссылки. Правила Telegram: 5–32 символа, латиница,
 * цифры и «_», начинается с буквы.
 */
const optionalTelegram = z
  .string()
  .trim()
  .transform((value) => value.replace(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//i, '').replace(/^@/, ''))
  .pipe(z.string().regex(/^$|^[A-Za-z][A-Za-z0-9_]{4,31}$/, 'Ник Telegram: 5–32 символа, латиница, цифры и «_»'))
  .nullish()
  .transform((value) => value || null);

/**
 * Дата срока доступа 'ГГГГ-ММ-ДД' в диапазоне терминалов. Одно правило
 * на форму сотрудника и массовое изменение срока (шаг 75).
 */
export const validityDateSchema = z
  .iso.date('Дата в формате ГГГГ-ММ-ДД')
  .refine((value) => value >= VALIDITY_MIN_DATE && value <= VALIDITY_MAX_DATE, 'Дата — с 01.01.2000 по 31.12.2037');

/** Дата срока в форме; пустая строка из поля даты — «без ограничения». */
const optionalValidityDate = z
  .union([z.literal(''), validityDateSchema])
  .nullish()
  .transform((value) => value || null);

/**
 * Пол сотрудника (шаг 164) — обязателен, по умолчанию `male` (решение заказчика):
 * по нему согласуются тексты рассылок — «пришёл» / «пришла». ФИО не склоняется.
 */
export const PERSONA_GENDERS = ['male', 'female'] as const;
export type PersonaGender = (typeof PERSONA_GENDERS)[number];

/**
 * Создание и изменение сотрудника — одна схема на оба случая: `PUT` — полная
 * замена, как в справочниках (см. saveAccessGroupSchema, saveScheduleSchema).
 */
export const savePersonaSchema = z
  .object({
    lastName: namePart('Укажите фамилию'),
    firstName: namePart('Укажите имя'),
    middleName: optionalNamePart,
    /** Не передан — `male`, как и в БД. */
    gender: z.enum(PERSONA_GENDERS).default('male'),
    personnelNumber: optionalText(32),
    departmentId: entityIdSchema,
    accessGroupId: entityIdSchema,
    positionId: entityIdSchema.nullish().transform((value) => value ?? null),
    phone: optionalPhone,
    email: optionalEmail,
    telegram: optionalTelegram,
    note: optionalText(1000),
    validFrom: optionalValidityDate,
    validUntil: optionalValidityDate,
    /** Повтор запроса после persona.fioExists — «да, это другой человек». */
    confirmDuplicateFio: z.boolean().optional(),
  })
  .superRefine((persona, ctx) => {
    if (persona.validFrom !== null && persona.validUntil !== null && persona.validFrom > persona.validUntil) {
      ctx.addIssue({
        code: 'custom',
        path: ['validUntil'],
        message: 'Окончание срока раньше начала',
      });
    }
  });

export type SavePersonaDto = z.infer<typeof savePersonaSchema>;

/** Сотрудник — карточка/форма. Даты срока — строками 'ГГГГ-ММ-ДД' (см. date-only.ts на сервере). */
export interface PersonaDetail {
  id: string;
  lastName: string;
  firstName: string;
  middleName: string | null;
  fio: string;
  gender: PersonaGender;
  personnelNumber: string | null;
  /** Номер сотрудника в терминале (employeeNo, шаг 91) — только для чтения, выдаётся сервером. */
  terminalNo: number;
  department: { id: string; name: string };
  position: { id: string; name: string } | null;
  accessGroup: { id: string; name: string };
  phone: string | null;
  email: string | null;
  /** Ник Telegram без «@». */
  telegram: string | null;
  note: string | null;
  validFrom: string | null;
  validUntil: string | null;
  /** Карты доступа по возрастанию slot. */
  cards: PersonaCardInfo[];
  /** Автономера по возрастанию slot. */
  plates: PersonaPlateInfo[];
  /** Назначен ли пин-код. Больше о пине в ответах нет ничего — ни значения, ни шифртекста (ADR-0009). */
  hasPin: boolean;
  /** Фото; `null` — не загружено. */
  photo: PersonaPhotoInfo | null;
  /** Фото удалено после явного отказа терминала; `null` — не удалялось или уже загружено новое. */
  photoDiscard: PhotoDiscardInfo | null;
  createdAt: string;
  updatedAt: string;
}

/** Справочные данные для формы сотрудника — под правом personas.view, независимо от прав на сами справочники. */
export interface PersonaReference {
  departments: Array<{ id: string; name: string; parentId: string | null; sortOrder: number }>;
  positions: Array<{ id: string; name: string }>;
  accessGroups: Array<{ id: string; name: string }>;
}

/** Число активных (неудалённых) сотрудников по подразделению — только прямые, без учёта поддерева. */
export type PersonaDepartmentCounts = Record<string, number>;

/** Размеры страницы в выпадающем списке корзины удалённых. */
export const PERSONA_PAGE_SIZES = [25, 50, 100] as const;

/**
 * Границы размера страницы. Список сотрудников подбирает размер под высоту
 * экрана, поэтому сервер принимает любое число в диапазоне, а не только
 * PERSONA_PAGE_SIZES; верхняя граница не даёт выгрузить всю базу одним запросом.
 */
export const PERSONA_PAGE_SIZE_MIN = 5;
export const PERSONA_PAGE_SIZE_MAX = 100;

/**
 * Колонки списка сотрудников в порядке показа — единственный перечень.
 * Из него строятся и меню «Колонки», и выбор поля поиска: новая колонка
 * без поиска по ней не скомпилируется (см. PersonaSearchField и подписи в ui.ts).
 */
export const PERSONA_COLUMN_IDS = [
  'fio',
  'personnelNumber',
  'department',
  'position',
  'accessGroup',
  'validity',
  'phone',
  'createdAt',
  'cards',
  'plates',
  'photo',
] as const;
export type PersonaColumnId = (typeof PERSONA_COLUMN_IDS)[number];

/** ФИО ищется по частям: «Иван» в имени и «Иван» в начале фамилии «Иванов» — разные запросы. */
export const PERSONA_NAME_PARTS = ['lastName', 'firstName', 'middleName'] as const;

/**
 * Поле поиска: часть ФИО или любая другая колонка, плюс `any` — по ФИО,
 * табельному, карте и автономеру сразу, как было до выбора поля.
 */
export type PersonaSearchField =
  | (typeof PERSONA_NAME_PARTS)[number]
  | Exclude<PersonaColumnId, 'fio'>
  | 'any';

/** Поля поиска в порядке меню: части ФИО на месте колонки ФИО, дальше — колонки по порядку. */
export const PERSONA_SEARCH_FIELDS: readonly PersonaSearchField[] = [
  ...PERSONA_NAME_PARTS,
  ...PERSONA_COLUMN_IDS.filter((id): id is Exclude<PersonaColumnId, 'fio'> => id !== 'fio'),
  'any',
];
export const personaSearchFieldSchema = z.enum(PERSONA_SEARCH_FIELDS as [PersonaSearchField, ...PersonaSearchField[]]);

/**
 * Поля, где вместо текста выбирается статус: срок доступа и фото. `q` для
 * них — значение из VALIDITY_STATUSES / PHOTO_FILTER_STATUSES.
 */
export const PERSONA_STATUS_SEARCH_FIELDS = ['validity', 'photo'] as const satisfies readonly PersonaSearchField[];

/** Белый список полей сортировки — клиент не может передать произвольное имя колонки. */
export const personaSortSchema = z.enum([
  'fio',
  'personnelNumber',
  'department',
  'position',
  'accessGroup',
  'validUntil',
  'createdAt',
  'photo',
]);
export type PersonaSort = z.infer<typeof personaSortSchema>;

/**
 * Поиск и страница — общие для списка (шаг 59) и корзины (шаг 78):
 * одно правило на оба экрана, иначе они разойдутся.
 */
const personaPageQueryShape = {
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((value) => value || undefined),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(PERSONA_PAGE_SIZE_MIN).max(PERSONA_PAGE_SIZE_MAX).default(50),
};

/**
 * Query-параметры `GET /personas` (шаг 59) плюс плоские параметры фильтра
 * (`dep`, `depSub`, `pos`, `grp`, `val` — шаг 63), собранные в `filter`.
 * `q` ищет и по части номера карты (шаг 65), если состоит только из цифр,
 * и по части автономера (шаг 66), если нормализуется как номер.
 * `field` сужает поиск до одного поля; по умолчанию `any` — внешнее API
 * ведёт себя как до появления выбора поля.
 */
export const personaListQuerySchema = z
  .object({
    ...personaPageQueryShape,
    field: personaSearchFieldSchema.default('any'),
    sort: personaSortSchema.default('fio'),
    order: z.enum(['asc', 'desc']).default('asc'),
    ...personaFilterQueryShape,
  })
  .transform(({ dep, depSub, pos, grp, val, photo, ...rest }, ctx) => ({
    ...rest,
    filter: assemblePersonaFilter({ dep, depSub, pos, grp, val, photo }, ctx),
  }));

export type PersonaListQueryDto = z.infer<typeof personaListQuerySchema>;

/** Строка списка сотрудников — облегчённая проекция PersonaDetail без note и дат создания записи в форме. */
export interface PersonaListItem {
  id: string;
  fio: string;
  personnelNumber: string | null;
  department: { id: string; name: string };
  position: { id: string; name: string } | null;
  accessGroup: { id: string; name: string };
  phone: string | null;
  validFrom: string | null;
  validUntil: string | null;
  /** Номера карт доступа по возрастанию slot. */
  cardNumbers: string[];
  /** Автономера в нормализованной форме по возрастанию slot. */
  plateNumbers: string[];
  /** Назначен ли пин-код — единственное, что о пине отдаётся наружу. */
  hasPin: boolean;
  /** URL превью фото (`?v=<sha256>`); `null` — фото нет. */
  photoThumbUrl: string | null;
  /**
   * Приговор терминала фото — для пометки на аватаре; `null` — фото нет.
   * `rejected` без фото (`photoThumbUrl === null`) — терминал отказал, и фото удалено.
   */
  photoVerdict: PhotoTerminalVerdict | null;
  createdAt: string;
}

/** Страница списка сотрудников — обычная постраничная выдача по номерам страниц (не keyset, см. задание шага 59). */
export interface PersonaListPage {
  items: PersonaListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** Query-параметры `GET /personas/deleted` (шаг 78): поиск и страница — как в списке, без фильтра и сортировки. */
export const deletedPersonaListQuerySchema = z.object(personaPageQueryShape);

export type DeletedPersonaListQueryDto = z.infer<typeof deletedPersonaListQuerySchema>;

/** Строка корзины удалённых сотрудников. */
export interface DeletedPersonaItem {
  id: string;
  fio: string;
  personnelNumber: string | null;
  department: { id: string; name: string };
  position: { id: string; name: string } | null;
  accessGroup: { id: string; name: string };
  deletedAt: string;
  /** Кто удалил — снимок из истории; null — удалён до появления истории (шаг 71). */
  deletedBy: string | null;
}

export interface DeletedPersonaPage {
  items: DeletedPersonaItem[];
  total: number;
  page: number;
  pageSize: number;
}

export const restorePersonaSchema = z.object({
  /** Повтор после persona.fioExists — «да, это другой человек». */
  confirmDuplicateFio: z.boolean().optional(),
});

export type RestorePersonaDto = z.infer<typeof restorePersonaSchema>;

export interface PersonaRestoreResult {
  persona: PersonaDetail;
  /** Номер оказался занят и очищен: кем занят. null — номер на месте (или его не было). */
  clearedPersonnelNumber: { number: string; ownerId: string; ownerFio: string } | null;
}
