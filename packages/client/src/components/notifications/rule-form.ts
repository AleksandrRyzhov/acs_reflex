import {
  defaultNotificationEmailMode,
  INTERCOM_NOTIFICATION_TRIGGERS,
  NOTIFICATION_MESSAGES,
  NOTIFICATION_RULE_DEFAULT_DIGEST_MINUTES,
  NOTIFICATION_RULE_DEFAULT_OFFLINE_MINUTES,
  NOTIFICATION_TRIGGERS,
  notificationTriggersAllowPhoto,
  notificationTriggersScope,
  saveNotificationRuleSchema,
  UI_MESSAGES,
  type NotificationEmailDigestMinutes,
  type NotificationEmailMode,
  type NotificationRuleItem,
  type NotificationTrigger,
  type NotificationTriggerScope,
  type SaveNotificationRuleInput,
  type Features,
} from '@reflex/shared';
import { isFeatureOn, notificationTriggerFeature } from '../../lib/features';
import { zodFormValidator } from '../../lib/forms';
import type { RuleTemplate } from './rule-templates';

/** Вид событий в редакторе — группа каталога «Люди» / «Безопасность» / «Система» / «Домофон» (номер группы). */
export type TriggerKind = '0' | '1' | '2' | '3';

export const TRIGGER_KINDS: readonly TriggerKind[] = ['0', '1', '2', '3'];

export function kindTriggers(kind: TriggerKind): readonly NotificationTrigger[] {
  return NOTIFICATION_MESSAGES.triggerGroups[Number(kind)]!.triggers;
}

/**
 * Предлагается ли событие в редакторе (ADR-0052): его функция включена — или
 * оно уже было в сохранённом правиле (`kept`). Правило с вызовом домофона при
 * выключенной домофонии открывается с ним выбранным и сохраняется без потерь.
 */
export function triggerOffered(
  trigger: NotificationTrigger,
  features: Features,
  kept: readonly NotificationTrigger[],
): boolean {
  return isFeatureOn(notificationTriggerFeature(trigger), features) || kept.includes(trigger);
}

/** События вида, которые предлагаются (`triggerOffered`). */
export function offeredKindTriggers(
  kind: TriggerKind,
  features: Features,
  kept: readonly NotificationTrigger[],
): NotificationTrigger[] {
  return kindTriggers(kind).filter((trigger) => triggerOffered(trigger, features, kept));
}

/** Виды с хотя бы одним предлагаемым событием: «Домофон» при выключенной домофонии — только у правила с вызовом. */
export function offeredTriggerKinds(features: Features, kept: readonly NotificationTrigger[]): TriggerKind[] {
  return TRIGGER_KINDS.filter((kind) => offeredKindTriggers(kind, features, kept).length > 0);
}

/** Вид правила — группа его первого события; нового — «Люди». */
export function kindOf(triggers: readonly NotificationTrigger[]): TriggerKind {
  const first = triggers[0];
  const groups: readonly { triggers: readonly NotificationTrigger[] }[] = NOTIFICATION_MESSAGES.triggerGroups;
  const index = first ? groups.findIndex((group) => group.triggers.includes(first)) : 0;
  return String(Math.max(0, index)) as TriggerKind;
}

/**
 * Значения формы. Зоны — строками (значение `MultiSelect`), «когда» — отдельным
 * переключателем: расписание выбирается, только если выбрано «по расписанию».
 */
export interface RuleFormValues {
  name: string;
  enabled: boolean;
  kind: TriggerKind;
  triggers: NotificationTrigger[];
  personaIds: string[];
  departmentIds: string[];
  deviceIds: string[];
  territoryIds: string[];
  /** Номера домофона (шаг 180): только при событиях вызова. */
  numberIds: string[];
  when: 'always' | 'schedule';
  activeScheduleId: string | null;
  attachPhoto: boolean;
  offlineMinutes: number | string;
  recipientIds: string[];
  /** Письма сразу или сводкой (шаг 171); `null` — не выбрано: по событиям (`defaultNotificationEmailMode`). */
  emailMode: NotificationEmailMode | null;
  emailDigestMinutes: NotificationEmailDigestMinutes;
}

/** Режим писем формы: выбранный, а пока не выбран — по событиям, как решит сервер. */
export function formEmailMode(values: Pick<RuleFormValues, 'emailMode' | 'triggers'>): NotificationEmailMode {
  return values.emailMode ?? defaultNotificationEmailMode(values.triggers);
}

/**
 * Начальные значения: правило — его данные; шаблон (шаг 168) — название и
 * события из него, остальное как у нового.
 */
export function initialRuleValues(rule: NotificationRuleItem | null, template: RuleTemplate | null = null): RuleFormValues {
  if (!rule) {
    return {
      name: template ? UI_MESSAGES.notifications.rules.templates[template.key] : '',
      enabled: true,
      kind: template ? kindOf(template.triggers) : '0',
      triggers: template ? [...template.triggers] : [],
      personaIds: [],
      departmentIds: [],
      deviceIds: [],
      territoryIds: [],
      numberIds: [],
      when: 'always',
      activeScheduleId: null,
      attachPhoto: false,
      offlineMinutes: NOTIFICATION_RULE_DEFAULT_OFFLINE_MINUTES,
      recipientIds: [],
      emailMode: null,
      emailDigestMinutes: NOTIFICATION_RULE_DEFAULT_DIGEST_MINUTES,
    };
  }
  return {
    name: rule.name,
    enabled: rule.enabled,
    kind: kindOf(rule.triggers),
    triggers: [...rule.triggers],
    personaIds: rule.personas.map((persona) => persona.id),
    departmentIds: rule.departments.map((department) => department.id),
    deviceIds: rule.devices.map((device) => device.id),
    territoryIds: rule.territories.map((territory) => String(territory.id)),
    numberIds: rule.numbers.map((number) => number.id),
    when: rule.activeSchedule ? 'schedule' : 'always',
    activeScheduleId: rule.activeSchedule?.id ?? null,
    attachPhoto: rule.attachPhoto,
    offlineMinutes: rule.offlineMinutes,
    recipientIds: rule.recipients.map((recipient) => recipient.id),
    emailMode: rule.emailMode,
    emailDigestMinutes: rule.emailDigestMinutes,
  };
}

/**
 * Область, к которой относятся фильтры: по выбранным событиям, а пока ничего
 * не выбрано — общая область вида (у «Людей» — сотрудники; у смешанных видов —
 * `null`, фильтров не видно, пока не выбрано событие).
 */
export function formScope(values: Pick<RuleFormValues, 'kind' | 'triggers'>): NotificationTriggerScope | null {
  return values.triggers.length > 0
    ? notificationTriggersScope(values.triggers)
    : notificationTriggersScope(kindTriggers(values.kind));
}

/** Событие, которое нельзя добавить к выбранным: другая область — к чему тогда фильтры. */
export function incompatibleTrigger(trigger: NotificationTrigger, chosen: readonly NotificationTrigger[]): boolean {
  if (chosen.length === 0 || chosen.includes(trigger)) return false;
  const scope = notificationTriggersScope(chosen);
  return scope !== null && NOTIFICATION_TRIGGERS[trigger].scope !== scope;
}

/** Есть ли среди событий вызовы домофона: к ним относится фильтр номеров (шаг 180). */
export function hasIntercomTrigger(triggers: readonly NotificationTrigger[]): boolean {
  return triggers.some((trigger) => INTERCOM_NOTIFICATION_TRIGGERS.has(trigger));
}

/**
 * Значения → тело запроса. Фильтры, которые не относятся к области выбранных
 * событий, не уходят (они только скрыты в форме), кадр — только когда он есть
 * у всех событий, расписание — только при «по расписанию».
 */
export function toRuleDto(values: RuleFormValues): SaveNotificationRuleInput {
  const scope = notificationTriggersScope(values.triggers);
  const people = scope === 'person';
  const place = scope === 'person' || scope === 'place';
  return {
    name: values.name,
    enabled: values.enabled,
    triggers: values.triggers,
    personaIds: people ? values.personaIds : [],
    departmentIds: people ? values.departmentIds : [],
    deviceIds: place ? values.deviceIds : [],
    territoryIds: place ? values.territoryIds.map(Number) : [],
    numberIds: hasIntercomTrigger(values.triggers) ? values.numberIds : [],
    activeScheduleId: values.when === 'schedule' ? values.activeScheduleId : null,
    attachPhoto: values.attachPhoto && notificationTriggersAllowPhoto(values.triggers),
    // Пустое поле у «не на связи» — ошибка схемы на поле; у других событий порог не нужен.
    offlineMinutes: !values.triggers.includes('deviceOffline')
      ? NOTIFICATION_RULE_DEFAULT_OFFLINE_MINUTES
      : typeof values.offlineMinutes === 'number'
        ? values.offlineMinutes
        : Number.NaN,
    recipientIds: values.recipientIds,
    // Передаётся всегда: иначе сервер при каждом сохранении брал бы режим по событиям заново.
    emailMode: formEmailMode(values),
    emailDigestMinutes: values.emailDigestMinutes,
  };
}

const schemaErrors = zodFormValidator(saveNotificationRuleSchema);

/** Проверка формы — та же схема, что у сервера, плюс «по расписанию» без расписания. */
export function validateRuleForm(values: RuleFormValues): Record<string, string> {
  const errors = schemaErrors(toRuleDto(values) as never);
  if (values.when === 'schedule' && values.activeScheduleId === null) {
    errors.activeScheduleId = UI_MESSAGES.notifications.rules.scheduleRequired;
  }
  return errors;
}
