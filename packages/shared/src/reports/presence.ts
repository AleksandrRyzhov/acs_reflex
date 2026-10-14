import { z } from 'zod';
import { booleanParam, entityIdSchema, listParam, territoryIdParam } from '../schemas/common';
import { REPORT_MAX_SCOPE_IDS } from './params';

/**
 * Параметры табло «Кто на объекте» — `GET /presence` (шаг 145). Те же списки,
 * что у отчётов, без периода: положение — всегда «сейчас».
 */
export const presenceQuerySchema = z.object({
  departments: listParam(entityIdSchema, REPORT_MAX_SCOPE_IDS),
  includeNested: booleanParam.default(true),
  territories: listParam(territoryIdParam, REPORT_MAX_SCOPE_IDS),
});

export type PresenceQueryDto = z.infer<typeof presenceQuerySchema>;

export interface PresenceZone {
  readonly territoryId: number;
  readonly name: string;
  /** Скрытая зона попадает в список, только если в ней кто-то числится. */
  readonly deleted: boolean;
  readonly count: number;
}

export interface PresencePerson {
  readonly personaId: string;
  readonly name: string;
  readonly departmentId: string;
  readonly departmentName: string;
  readonly territoryId: number;
  /** ISO — время прохода, после которого человек внутри. */
  readonly since: string;
  /** Текущее имя двери; `null` — дверь удалена. */
  readonly deviceName: string | null;
  /** Внутри дольше суток — возможно, вышел по кнопке (ADR-0029, «Последствия»). */
  readonly overDay: boolean;
}

/** Ответ `GET /presence` — кто сейчас внутри и в какой зоне (ADR-0029, п. 4). */
export interface PresenceSnapshot {
  readonly generatedAt: string;
  /** Нескрытые зоны (и с нулём) и скрытые, где кто-то числится; по убыванию числа. */
  readonly zones: readonly PresenceZone[];
  /** По ФИО. */
  readonly people: readonly PresencePerson[];
  /** Двери, где выход только кнопкой: люди, вышедшие через них, числятся внутри (ADR-0025). */
  readonly exitButtonOnlyDoors: readonly { readonly deviceId: string; readonly name: string }[];
}

/** Ответ `GET /presence/summary` — плашка на главной. */
export interface PresenceSummary {
  readonly generatedAt: string;
  readonly zones: readonly PresenceZone[];
  readonly total: number;
}
