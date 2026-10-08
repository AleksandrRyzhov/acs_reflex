import { z } from 'zod';
import { directoryNameSchema } from './common';

/**
 * Номер зоны в пути запроса. Зона — исключение из UUID-правила (ADR-0025, п. 2):
 * номер пишется в каждую строку прохода, поэтому `entityIdSchema` здесь не подходит.
 * Верхняя граница — `INT` Postgres: больше — 400, а не 500 от базы.
 */
export const territoryIdParamSchema = z.object({
  id: z.coerce
    .number('Некорректный идентификатор')
    .int('Некорректный идентификатор')
    .positive('Некорректный идентификатор')
    .max(2_147_483_647, 'Некорректный идентификатор'),
});

export type TerritoryIdParam = z.infer<typeof territoryIdParamSchema>;

/** Список зон: без параметра — нескрытые, `deleted=true` — только скрытые. */
export const listTerritoriesQuerySchema = z.object({
  deleted: z.enum(['true', 'false']).optional(),
});

export type ListTerritoriesQuery = z.infer<typeof listTerritoriesQuerySchema>;

/**
 * Создание и изменение зоны — одна схема на оба случая (полная замена
 * редактируемых полей, PUT), как у должностей и групп доступа.
 */
export const saveTerritorySchema = z.object({
  name: directoryNameSchema,
  description: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((value) => value || null),
});

export type SaveTerritoryDto = z.infer<typeof saveTerritorySchema>;

/** Зона в списке и в карточке. */
export interface TerritoryItem {
  id: number;
  name: string;
  description: string | null;
  /** Скрыта (ADR-0025, п. 3): в списке не видна, события ссылаются на неё по-прежнему. */
  deleted: boolean;
  /** Сколько дверей стоит в зоне (зона двери, а не вторая сторона). */
  deviceCount: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Куда пускает источник прохода относительно зоны двери (ADR-0025, п. 4):
 * `in` — со второй стороны в зону, `out` — из зоны на вторую сторону.
 */
export const PLACEMENT_DIRECTIONS = ['in', 'out'] as const;
export type PlacementDirection = (typeof PLACEMENT_DIRECTIONS)[number];

/** Зона в ответах: скрытая — с пометкой (события и двери ссылаются на неё навсегда). */
export interface TerritoryRef {
  id: number;
  name: string;
  deleted: boolean;
}

/** Размещение двери (шаг 131): зона, вторая сторона и направления терминала и кнопки выхода. */
export interface DevicePlacement {
  territory: TerritoryRef;
  /** null — снаружи. */
  outer: TerritoryRef | null;
  /** null — проходы через терминал не учитываются (например, терминал регистрации). */
  terminalDirection: PlacementDirection | null;
  /** То же для кнопки выхода. */
  buttonDirection: PlacementDirection | null;
}

/** Дверь на экране «Территории» (шаг 132): устройство и его размещение. */
export interface TerritoryLayoutDoor {
  deviceId: string;
  deviceName: string;
  /** null — не размещена («Без зоны»). */
  placement: DevicePlacement | null;
}

/**
 * Экран «Территории» одним запросом (шаг 132): зоны и все двери. Отдельный
 * маршрут под `territories.view` — у оператора может не быть `devices.view`
 * (та же проблема прав, что у справочника групп доступа, шаг 54).
 */
export interface TerritoryLayout {
  /** Нескрытые зоны, по имени. */
  territories: TerritoryItem[];
  /** Все устройства, по имени. */
  doors: TerritoryLayoutDoor[];
}

/**
 * Справочник окна размещения в карточке устройства (шаг 133). Под `devices.manage`:
 * у установщика может не быть `territories.view` (приём шага 54).
 */
export interface DevicePlacementReference {
  /** Нескрытые зоны, по имени. */
  territories: Array<{ id: number; name: string }>;
}

/** Группа доступа в предпросмотре размещения: сколько неудалённых сотрудников затронет. */
export interface PlacementImpactGroup {
  accessGroupId: string;
  name: string;
  personaCount: number;
}

/**
 * Последствия размещения до сохранения (шаг 138, ADR-0026, п. 9): какие группы
 * дверь начнёт и перестанет пускать. Смена только второй стороны и направлений —
 * оба списка пустые: доступ от них не зависит.
 */
export interface PlacementImpact {
  gains: PlacementImpactGroup[];
  losses: PlacementImpactGroup[];
}

/**
 * Откуда и куда прошёл — в журнале и фотоконтроле (ADR-0025, п. 8). Сторона
 * `null` — снаружи; у события без направления вместо объекта `null`.
 */
export interface TerritoryMovement {
  from: TerritoryRef | null;
  to: TerritoryRef | null;
}
