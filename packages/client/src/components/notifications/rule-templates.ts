import { NOTIFICATION_TRIGGERS, UI_MESSAGES, type Features, type NotificationTrigger, type Permission } from '@reflex/shared';
import { isFeatureOn, notificationTriggerFeature } from '../../lib/features';

export type RuleTemplateKey = keyof typeof UI_MESSAGES.notifications.rules.templates;

export interface RuleTemplate {
  readonly key: RuleTemplateKey;
  readonly triggers: readonly NotificationTrigger[];
}

/**
 * Шаблоны правил (шаг 168): название и события заполнены, получателей
 * оператор выбирает сам. Порядок — как в меню «Из шаблона».
 */
export const RULE_TEMPLATES: readonly RuleTemplate[] = [
  { key: 'fire', triggers: ['emergency'] },
  { key: 'offline', triggers: ['deviceOffline'] },
  { key: 'logins', triggers: ['loginFailures'] },
  { key: 'server', triggers: ['serverHealth'] },
  { key: 'arrivals', triggers: ['arrival', 'departure'] },
  { key: 'intercom', triggers: ['intercomCall', 'intercomMissed'] },
];

/** Шаблоны меню «Из шаблона»: с событием выключенной функции (ADR-0052) шаблона нет. */
export function visibleRuleTemplates(features: Features): RuleTemplate[] {
  return RULE_TEMPLATES.filter((template) =>
    template.triggers.every((trigger) => isFeatureOn(notificationTriggerFeature(trigger), features)),
  );
}

/** Права, без которых правило из шаблона не сохранить (ADR-0032, п. 4). */
export function templatePermissions(template: RuleTemplate): readonly Permission[] {
  return [...new Set(template.triggers.map((trigger) => NOTIFICATION_TRIGGERS[trigger].requiredPermission))];
}
