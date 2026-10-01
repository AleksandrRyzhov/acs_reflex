import { z } from 'zod';
import { assemblePersonaFilter, personaFilterQueryShape } from '../personas/filter';
import { VALIDITY_MAX_DATE, VALIDITY_MIN_DATE } from '../personas/validity';
import { entityIdSchema } from './common';
import type { PersonaCardInfo } from './persona-card';
import type { PersonaPhotoInfo, PhotoTerminalVerdict } from './persona-photo';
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
 * Создание и изменение сотрудника — одна схема на оба случая: `PUT` — полная
 * замена, как в справочниках (см. saveAccessGroupSchema, saveScheduleSchema).
 */
export const savePersonaSchema = z
  .object({
    lastName: namePart('Укажите фамилию'),
    firstName: namePart('Укажите имя'),
    middleName: optionalNamePart,
    personnelNumber: optionalText(32),
    departmentId: entityIdSchema,
    accessGroupId: entityIdSchema,
    positionId: entityIdSchema.nullish().transform((value) => value ?? null),
    phone: optionalPhone,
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
  personnelNumber: string | null;
  /** Номер сотрудника в терминале (employeeNo, шаг 91) — только для чтения, выдаётся сервером. */
  terminalNo: number;
  department: { id: string; name: string };
  position: { id: string; name: string } | null;
  accessGroup: { id: string; name: string };
  phone: string | null;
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

/** Размеры страницы списка сотрудников — фиксированный набор, а не произвольное число от клиента. */
export const PERSONA_PAGE_SIZES = [25, 50, 100] as const;

/** Белый список полей сортировки — клиент не может передать произвольное имя колонки. */
export const personaSortSchema = z.enum([
  'fio',
  'personnelNumber',
  'department',
  'position',
  'accessGroup',
  'validUntil',
  'createdAt',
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
  pageSize: z.coerce
    .number()
    .int()
    .refine((value) => (PERSONA_PAGE_SIZES as readonly number[]).includes(value), 'Недопустимый размер страницы')
    .default(50),
};

/**
 * Query-параметры `GET /personas` (шаг 59) плюс плоские параметры фильтра
 * (`dep`, `depSub`, `pos`, `grp`, `val` — шаг 63), собранные в `filter`.
 * `q` ищет и по части номера карты (шаг 65), если состоит только из цифр,
 * и по части автономера (шаг 66), если нормализуется как номер.
 */
export const personaListQuerySchema = z
  .object({
    ...personaPageQueryShape,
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
  /** Приговор терминала фото — для пометки на аватаре; `null` — фото нет. */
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
