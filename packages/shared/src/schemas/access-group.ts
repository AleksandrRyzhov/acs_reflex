import { z } from 'zod';
import { directoryNameSchema, entityIdSchema } from './common';

/** Ограничение терминалов Hikvision: не более 128 групп доступа. */
export const ACCESS_GROUPS_LIMIT = 128;

export const accessGroupItemSchema = z.object({
  deviceId: entityIdSchema,
  scheduleId: entityIdSchema,
});

export type AccessGroupItemDto = z.infer<typeof accessGroupItemSchema>;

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
    items: z.array(accessGroupItemSchema).max(200),
  })
  .superRefine((group, ctx) => {
    const seen = new Map<string, number>();
    group.items.forEach((item, index) => {
      const firstIndex = seen.get(item.deviceId);
      if (firstIndex !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'deviceId'],
          message: 'Устройство уже есть в группе',
        });
      } else {
        seen.set(item.deviceId, index);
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
  itemCount: number;
  updatedAt: string;
}

/** Элемент состава группы доступа с именами для отображения. */
export interface AccessGroupDetailItem {
  deviceId: string;
  deviceName: string;
  scheduleId: string;
  scheduleName: string;
}

/** Группа доступа с составом (карточка/форма). */
export interface AccessGroupDetail {
  id: string;
  name: string;
  description: string | null;
  /** Номер группы (1..128) для терминалов. Наружу — для диагностики, экран не показывает. */
  slot: number;
  items: AccessGroupDetailItem[];
  createdAt: string;
  updatedAt: string;
}

/** Справочные данные для формы группы доступа — только то, что нужно для выбора. */
export interface AccessGroupReference {
  devices: Array<{ id: string; name: string }>;
  schedules: Array<{ id: string; name: string }>;
}
