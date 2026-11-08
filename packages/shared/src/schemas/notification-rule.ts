import { z } from 'zod';
import {
  INTERCOM_NOTIFICATION_TRIGGERS,
  NOTIFICATION_TRIGGER_KEYS,
  NOTIFICATION_TRIGGERS,
  type NotificationTrigger,
  type NotificationTriggerScope,
} from '../notifications/triggers';
import { entityIdSchema } from './common';
import type { NotificationChannel, NotificationRecipientStatus } from './notification-recipient';

/** Не больше стольких значений в одном списке правила (сотрудники, подразделения, двери, зоны, получатели). */
export const NOTIFICATION_RULE_MAX_IDS = 100;

/** «Не на связи дольше N минут» (`deviceOffline`): по умолчанию и пределы — те же, что в CHECK. */
export const NOTIFICATION_RULE_DEFAULT_OFFLINE_MINUTES = 5;
export const NOTIFICATION_RULE_MAX_OFFLINE_MINUTES = 1440;

/**
 * Как часто писать на почту (шаг 170, ADR-0034 п. 7): `immediate` — письмо на
 * каждое событие, `digest` — сводкой раз в 5 / 15 / 60 минут. Telegram это не касается.
 */
export const NOTIFICATION_EMAIL_MODES = ['immediate', 'digest'] as const;
export type NotificationEmailMode = (typeof NOTIFICATION_EMAIL_MODES)[number];
export const NOTIFICATION_EMAIL_DIGEST_MINUTES = [5, 15, 60] as const;
export type NotificationEmailDigestMinutes = (typeof NOTIFICATION_EMAIL_DIGEST_MINUTES)[number];
export const NOTIFICATION_RULE_DEFAULT_DIGEST_MINUTES: NotificationEmailDigestMinutes = 5;

/** Тревоги: по умолчанию — письмо сразу. */
const ALARM_TRIGGERS: ReadonlySet<NotificationTrigger> = new Set<NotificationTrigger>([
  'doorAlarm',
  'deviceTamper',
  'unknownPerson',
  'emergency',
]);

/**
 * Уходят письмом сразу при любой настройке правила (подпись в форме это
 * говорит): пожар, с этапа 6 — вызов домофона.
 */
export const EMAIL_ALWAYS_IMMEDIATE_TRIGGERS: ReadonlySet<NotificationTrigger> = new Set<NotificationTrigger>([
  'emergency',
  'intercomCall',
]);

/** Режим почты по умолчанию в форме: сразу, если все события — тревоги; иначе сводкой. */
export function defaultNotificationEmailMode(triggers: readonly NotificationTrigger[]): NotificationEmailMode {
  return triggers.length > 0 && triggers.every((trigger) => ALARM_TRIGGERS.has(trigger)) ? 'immediate' : 'digest';
}

/** Список правила: повторы схлопываются — пара «правило — сущность» в таблице одна. */
function idList<T extends string | number>(item: z.ZodType<T>) {
  return z
    .array(item)
    .max(NOTIFICATION_RULE_MAX_IDS, `Не больше ${NOTIFICATION_RULE_MAX_IDS} значений`)
    .default([])
    .transform((ids) => [...new Set(ids)]);
}

/** Общая область выбранных триггеров; `null` — у триггеров разные области. */
export function notificationTriggersScope(triggers: readonly NotificationTrigger[]): NotificationTriggerScope | null {
  const scopes = new Set(triggers.map((trigger) => NOTIFICATION_TRIGGERS[trigger].scope));
  return scopes.size === 1 ? [...scopes][0]! : null;
}

/** Можно ли приложить кадр: у всех триггеров `photo: true`. */
export function notificationTriggersAllowPhoto(triggers: readonly NotificationTrigger[]): boolean {
  return triggers.length > 0 && triggers.every((trigger) => NOTIFICATION_TRIGGERS[trigger].photo);
}

/**
 * Правило рассылки (шаг 163, ADR-0032, п. 5): что случилось (триггеры), о ком и
 * где (область), когда активно (расписание) и кому. Подразделения — всегда с
 * вложенными. Права редактора на триггеры проверяет сервер.
 */
export const saveNotificationRuleSchema = z
  .object({
    name: z.string().trim().min(1, 'Укажите название').max(100, 'Не длиннее 100 символов'),
    enabled: z.boolean().default(true),
    triggers: z
      .array(z.enum(NOTIFICATION_TRIGGER_KEYS, 'Неизвестное событие'))
      .min(1, 'Выберите хотя бы одно событие')
      .transform((triggers) => [...new Set(triggers)]),
    personaIds: idList(entityIdSchema),
    departmentIds: idList(entityIdSchema),
    deviceIds: idList(entityIdSchema),
    territoryIds: idList(z.number().int().positive('Некорректный идентификатор')),
    /** Номера домофона (шаг 180): фильтр только триггеров вызова; на другие триггеры правила не влияет. */
    numberIds: idList(entityIdSchema),
    activeScheduleId: entityIdSchema.nullable().default(null),
    attachPhoto: z.boolean().default(false),
    offlineMinutes: z
      .number('Ожидается число минут')
      .int('Ожидается целое число минут')
      .min(1, 'Не меньше 1')
      .max(NOTIFICATION_RULE_MAX_OFFLINE_MINUTES, `Не больше ${NOTIFICATION_RULE_MAX_OFFLINE_MINUTES}`)
      .default(NOTIFICATION_RULE_DEFAULT_OFFLINE_MINUTES),
    /** Не передан — по триггерам (`defaultNotificationEmailMode`). */
    emailMode: z.enum(NOTIFICATION_EMAIL_MODES, 'Выберите: сразу или сводкой').optional(),
    emailDigestMinutes: z
      .union(
        NOTIFICATION_EMAIL_DIGEST_MINUTES.map((minutes) => z.literal(minutes)),
        'Сводка — раз в 5, 15 или 60 минут',
      )
      .default(NOTIFICATION_RULE_DEFAULT_DIGEST_MINUTES),
    recipientIds: z
      .array(entityIdSchema)
      .min(1, 'Выберите хотя бы одного получателя')
      .max(NOTIFICATION_RULE_MAX_IDS, `Не больше ${NOTIFICATION_RULE_MAX_IDS} значений`)
      .transform((ids) => [...new Set(ids)]),
  })
  .superRefine((dto, ctx) => {
    // Пустой список уже отклонён `min(1)` — второй ошибки «смешанные» у него нет.
    if (dto.triggers.length === 0) return;
    const scope = notificationTriggersScope(dto.triggers);
    if (scope === null) {
      // Иначе непонятно, к чему фильтр сотрудников: к проходу или к тревоге двери.
      ctx.addIssue({
        code: 'custom',
        path: ['triggers'],
        message: 'Выберите события одного вида: о сотрудниках, о месте или о системе',
      });
      return;
    }
    if (scope !== 'person') {
      if (dto.personaIds.length > 0) {
        ctx.addIssue({ code: 'custom', path: ['personaIds'], message: 'Эти события не связаны с сотрудниками' });
      }
      if (dto.departmentIds.length > 0) {
        ctx.addIssue({ code: 'custom', path: ['departmentIds'], message: 'Эти события не связаны с сотрудниками' });
      }
    }
    if (scope === 'none') {
      if (dto.deviceIds.length > 0) {
        ctx.addIssue({ code: 'custom', path: ['deviceIds'], message: 'Эти события не связаны с дверями' });
      }
      if (dto.territoryIds.length > 0) {
        ctx.addIssue({ code: 'custom', path: ['territoryIds'], message: 'Эти события не связаны с зонами' });
      }
    }
    if (dto.numberIds.length > 0 && !dto.triggers.some((trigger) => INTERCOM_NOTIFICATION_TRIGGERS.has(trigger))) {
      ctx.addIssue({ code: 'custom', path: ['numberIds'], message: 'Эти события не связаны с вызовами домофона' });
    }
    if (dto.attachPhoto && !notificationTriggersAllowPhoto(dto.triggers)) {
      ctx.addIssue({
        code: 'custom',
        path: ['attachPhoto'],
        message: 'Кадр с камеры есть только у событий прохода, отказа и вызова домофона',
      });
    }
  })
  // Порог «не на связи» имеет смысл только у deviceOffline — иначе сбрасывается без ошибки.
  .transform((dto) => ({
    ...dto,
    emailMode: dto.emailMode ?? defaultNotificationEmailMode(dto.triggers),
    offlineMinutes: dto.triggers.includes('deviceOffline')
      ? dto.offlineMinutes
      : NOTIFICATION_RULE_DEFAULT_OFFLINE_MINUTES,
  }));

export type SaveNotificationRuleInput = z.input<typeof saveNotificationRuleSchema>;
export type SaveNotificationRuleDto = z.output<typeof saveNotificationRuleSchema>;

/** `PUT /notification-rules/:id/enabled`. */
export const setNotificationRuleEnabledSchema = z.object({ enabled: z.boolean('Ожидается да или нет') });
export type SetNotificationRuleEnabledDto = z.infer<typeof setNotificationRuleEnabledSchema>;

/** Правило в списке и в ответе: области — с именами, по имени. */
export interface NotificationRuleItem {
  id: string;
  name: string;
  enabled: boolean;
  triggers: NotificationTrigger[];
  /** Мягко удалённый сотрудник остаётся в правиле с пометкой. */
  personas: Array<{ id: string; name: string; deleted: boolean }>;
  departments: Array<{ id: string; name: string }>;
  devices: Array<{ id: string; name: string }>;
  /** Скрытая зона остаётся в правиле с пометкой. */
  territories: Array<{ id: number; name: string; hidden: boolean }>;
  /** Номера домофона правила (шаг 180): пусто — любые. */
  numbers: Array<{ id: string; number: string; name: string }>;
  /** Когда правило активно; `null` — всегда. */
  activeSchedule: { id: string; name: string } | null;
  attachPhoto: boolean;
  offlineMinutes: number;
  emailMode: NotificationEmailMode;
  emailDigestMinutes: NotificationEmailDigestMinutes;
  recipients: Array<{ id: string; name: string; channel: NotificationChannel; status: NotificationRecipientStatus }>;
  createdAt: string;
  updatedAt: string;
}
