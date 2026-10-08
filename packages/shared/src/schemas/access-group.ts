import { z } from 'zod';
import { directoryNameSchema, entityIdSchema } from './common';

/** Ограничение терминалов Hikvision: не более 128 групп доступа. */
export const ACCESS_GROUPS_LIMIT = 128;

/**
 * Строка группы (ADR-0026): зона + расписание; все двери зоны или выбранные.
 * У «всех дверей» список дверей очищается: дверь, добавленная в зону позже, пускает и так.
 */
export const accessGroupZoneSchema = z
  .object({
    territoryId: z.number({ error: 'Выберите зону' }).int().positive('Выберите зону'),
    scheduleId: entityIdSchema,
    allDoors: z.boolean(),
    deviceIds: z.array(entityIdSchema).max(100).default([]),
  })
  .transform((zone) => (zone.allDoors ? { ...zone, deviceIds: [] } : { ...zone, deviceIds: [...new Set(zone.deviceIds)] }));

export type AccessGroupZoneDto = z.infer<typeof accessGroupZoneSchema>;

/**
 * Создание и изменение группы доступа — одна схема на оба случая:
 * состав всегда сохраняется целиком (полная замена элементов), как у расписаний.
 */
export const saveAccessGroupSchema = z
  .object({
    name: directoryNameSchema,
    description: z
      .string()
      .trim()
      .max(500)
      .nullish()
      .transform((value) => value || null),
    // .default([]) — нарочно: тесты сотрудников создают группы без состава.
    zones: z.array(accessGroupZoneSchema).max(200).default([]),
  })
  .superRefine((group, ctx) => {
    const seen = new Set<number>();
    group.zones.forEach((zone, index) => {
      if (seen.has(zone.territoryId)) {
        ctx.addIssue({ code: 'custom', path: ['zones', index, 'territoryId'], message: 'Зона уже есть в группе' });
      }
      seen.add(zone.territoryId);
      if (!zone.allDoors && zone.deviceIds.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['zones', index, 'deviceIds'], message: 'Выберите двери' });
      }
    });
  });

export type SaveAccessGroupDto = z.infer<typeof saveAccessGroupSchema>;

/** Группа доступа в списке. */
export interface AccessGroupListItem {
  id: string;
  name: string;
  description: string | null;
  /** Номер группы (1..128) для терминалов. Наружу — для диагностики, экран не показывает. */
  slot: number;
  /** Строк «зона + расписание». */
  zoneCount: number;
  /** Дверей, через которые группа пускает сейчас (effectiveGrantsSql). */
  doorCount: number;
  updatedAt: string;
}

/**
 * Строка группы с именами для отображения. `doors` у «всех дверей» — текущие двери
 * зоны (через них группа пускает), у «выбранных» — выбранные.
 */
export interface AccessGroupDetailZone {
  territoryId: number;
  territoryName: string;
  scheduleId: string;
  scheduleName: string;
  allDoors: boolean;
  doors: Array<{ deviceId: string; deviceName: string }>;
}

/** Группа доступа с составом (карточка/форма). */
export interface AccessGroupDetail {
  id: string;
  name: string;
  description: string | null;
  /** Номер группы (1..128) для терминалов. Наружу — для диагностики, экран не показывает. */
  slot: number;
  /** По имени зоны. */
  zones: AccessGroupDetailZone[];
  createdAt: string;
  updatedAt: string;
}

/** Справочные данные для формы группы доступа — только то, что нужно для выбора. */
export interface AccessGroupReference {
  /** Нескрытые зоны с текущими дверями; дверь без зоны в группу не попадает (ADR-0026, п. 3). */
  territories: Array<{ id: number; name: string; doors: Array<{ id: string; name: string }> }>;
  schedules: Array<{ id: string; name: string }>;
}
