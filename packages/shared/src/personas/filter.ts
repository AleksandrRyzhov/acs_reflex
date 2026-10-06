import { z } from 'zod';
import { entityIdSchema } from '../schemas/common';
import { VALIDITY_STATUSES } from './validity';

/**
 * Фильтр сотрудников (шаг 63): по подразделениям, должностям и группам
 * доступа — в режиме «любое из» или «ни одно из», и по статусу срока
 * доступа. Одна модель на список (шаги 60, 64) и массовые операции
 * (шаг 75): предпросмотр и применение обязаны отбирать одних и тех же
 * людей, поэтому фильтр описан здесь один раз.
 *
 * Измерения объединяются по И; внутри измерения — «любое из» (`include`)
 * или «ни одно из» (`exclude`).
 */

export const FILTER_MODES = ['include', 'exclude'] as const;
export type FilterMode = (typeof FILTER_MODES)[number];

/** Значение «без должности» в фильтре по должностям. */
export const NO_POSITION = 'none';

/**
 * Фото и что о нём сказали терминалы: `none` — фото нет, остальные —
 * приговор терминала (`PHOTO_TERMINAL_VERDICTS`). Отбор «не подходит» —
 * и помеченные фото, и удалённые после отказа терминала (у них фото нет:
 * попадают и в `none`) —
 * список тех, кому надо загрузить другое фото.
 */
export const PHOTO_FILTER_STATUSES = ['none', 'unchecked', 'accepted', 'rejected'] as const;
export type PhotoFilterStatus = (typeof PHOTO_FILTER_STATUSES)[number];

export const personaFilterSchema = z.object({
  departments: z
    .object({
      mode: z.enum(FILTER_MODES),
      ids: z.array(entityIdSchema).min(1).max(100),
      withDescendants: z.boolean(),
    })
    .optional(),
  positions: z
    .object({
      mode: z.enum(FILTER_MODES),
      ids: z.array(z.union([entityIdSchema, z.literal(NO_POSITION)])).min(1).max(100),
    })
    .optional(),
  accessGroups: z
    .object({
      mode: z.enum(FILTER_MODES),
      ids: z.array(entityIdSchema).min(1).max(128),
    })
    .optional(),
  /** Состояние срока доступа на сегодня: «любое из». Режима «кроме» нет — три статуса и так делят всех. */
  validity: z.array(z.enum(VALIDITY_STATUSES)).min(1).max(3).optional(),
  /** Фото: «любое из», как срок доступа. */
  photo: z.array(z.enum(PHOTO_FILTER_STATUSES)).min(1).max(4).optional(),
});

export type PersonaFilter = z.infer<typeof personaFilterSchema>;

/**
 * Имена плоских параметров адресной строки для каждого измерения.
 * Короткие и читаемые глазами (`?dep=ex:<id>&depSub=1`), а не JSON.
 */
const PARAM_BY_DIMENSION = {
  departments: 'dep',
  positions: 'pos',
  accessGroups: 'grp',
  validity: 'val',
  photo: 'photo',
} as const satisfies Record<keyof PersonaFilter, string>;

const MODE_PREFIX: Record<FilterMode, string> = { include: 'in', exclude: 'ex' };

/** Фильтр → плоские параметры строки запроса. Пустые измерения в параметры не пишутся. */
export function encodePersonaFilter(filter: PersonaFilter): Record<string, string> {
  const params: Record<string, string> = {};

  if (filter.departments) {
    params.dep = `${MODE_PREFIX[filter.departments.mode]}:${filter.departments.ids.join(',')}`;
    if (filter.departments.withDescendants) params.depSub = '1';
  }
  if (filter.positions) {
    params.pos = `${MODE_PREFIX[filter.positions.mode]}:${filter.positions.ids.join(',')}`;
  }
  if (filter.accessGroups) {
    params.grp = `${MODE_PREFIX[filter.accessGroups.mode]}:${filter.accessGroups.ids.join(',')}`;
  }
  if (filter.validity) {
    params.val = filter.validity.join(',');
  }
  if (filter.photo) {
    params.photo = filter.photo.join(',');
  }

  return params;
}

interface ModeIds {
  mode: FilterMode;
  ids: string[];
}

/**
 * `in:<id>,<id>` / `ex:<id>` → `{ mode, ids }`. Здесь разбирается только
 * форма строки; сами id (UUID, `none`, лимиты) проверяет personaFilterSchema
 * при сборке — чтобы правила не жили в двух местах.
 */
const modeIdsParamSchema = z
  .string()
  .optional()
  .transform((value, ctx): ModeIds | undefined => {
    // Пустое значение (`?dep=`) — «измерение не задано», как и у `q`.
    if (!value) return undefined;
    const match = /^(in|ex):(.*)$/s.exec(value);
    if (!match) {
      ctx.addIssue({ code: 'custom', message: 'Ожидается in:<id>,… или ex:<id>,…' });
      return z.NEVER;
    }
    return { mode: match[1] === 'in' ? 'include' : 'exclude', ids: match[2]!.split(',') };
  });

const listParamSchema = z
  .string()
  .optional()
  .transform((value) => (value ? value.split(',') : undefined));

/** Плоские параметры фильтра — общая часть `personaFilterQuerySchema` и `personaListQuerySchema`. */
export const personaFilterQueryShape = {
  dep: modeIdsParamSchema,
  /** `1` — подразделения вместе с вложенными. Без `dep` ни на что не влияет. */
  depSub: z.enum(['0', '1']).optional(),
  pos: modeIdsParamSchema,
  grp: modeIdsParamSchema,
  val: listParamSchema,
  photo: listParamSchema,
};

const personaFilterQueryObject = z.object(personaFilterQueryShape);
type PersonaFilterQueryParsed = z.output<typeof personaFilterQueryObject>;

/**
 * Собирает разобранные плоские параметры в PersonaFilter и проверяет
 * его personaFilterSchema. Ошибки перекладываются на имя параметра
 * (`dep`, `val`) — в `fieldErrors` ответа 400 видно, какой параметр плох.
 */
export function assemblePersonaFilter(params: PersonaFilterQueryParsed, ctx: z.RefinementCtx): PersonaFilter {
  const raw: Record<string, unknown> = {};
  if (params.dep) raw.departments = { ...params.dep, withDescendants: params.depSub === '1' };
  if (params.pos) raw.positions = params.pos;
  if (params.grp) raw.accessGroups = params.grp;
  if (params.val) raw.validity = params.val;
  if (params.photo) raw.photo = params.photo;

  const parsed = personaFilterSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const dimension = issue.path[0] as keyof PersonaFilter;
      ctx.addIssue({ code: 'custom', message: issue.message, path: [PARAM_BY_DIMENSION[dimension] ?? '_'] });
    }
    return z.NEVER;
  }
  return parsed.data;
}

/** Плоские параметры строки запроса → PersonaFilter. Ошибка разбора — обычная ошибка валидации (400). */
export const personaFilterQuerySchema = personaFilterQueryObject.transform((params, ctx) => assemblePersonaFilter(params, ctx));
