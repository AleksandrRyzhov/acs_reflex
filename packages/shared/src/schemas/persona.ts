import { z } from 'zod';
import { VALIDITY_MAX_DATE, VALIDITY_MIN_DATE } from '../personas/validity';
import { entityIdSchema } from './common';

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

/** Дата срока доступа 'ГГГГ-ММ-ДД' в диапазоне терминалов; пустая строка из поля даты — «без ограничения». */
const optionalValidityDate = z
  .union([
    z.literal(''),
    z
      .iso.date('Дата в формате ГГГГ-ММ-ДД')
      .refine((value) => value >= VALIDITY_MIN_DATE && value <= VALIDITY_MAX_DATE, 'Дата — с 01.01.2000 по 31.12.2037'),
  ])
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
  department: { id: string; name: string };
  position: { id: string; name: string } | null;
  accessGroup: { id: string; name: string };
  phone: string | null;
  note: string | null;
  validFrom: string | null;
  validUntil: string | null;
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
