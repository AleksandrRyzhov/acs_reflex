import {
  EVENT_CATALOG,
  liveSectionsOf,
  type EventType,
  type LiveSection,
  type SseFrameActor,
  type SseFrameData,
  type SseFrameIds,
} from '@reflex/shared';

/** Одно событие для уведомления на вкладке. */
export interface LiveNoticeItem {
  readonly type: EventType;
  readonly title: string;
  readonly summary: string;
  readonly actor: SseFrameActor;
  readonly ids: SseFrameIds;
}

/**
 * Правило показа (шаг 196, ADR-0036, п. 1) — от дешёвой проверки к дорогой.
 * Связь и права уже проверены сервером: кадр без права сюда не дошёл бы.
 *
 * 1. Вкладка вне разделов — тишина.
 * 2. Кадр без данных или досылка по Last-Event-ID — данные перечитаны, а
 *    старое после обрыва пачкой не всплывает.
 * 3. Без оператора (система: сверка, связь устройств) или сам оператор —
 *    своё он видит по «Сохранено».
 * 4. Событие не из раздела открытой вкладки.
 */
export function liveNoticeFor(
  type: EventType,
  data: SseFrameData | null,
  section: LiveSection | null,
  meId: string | null,
): LiveNoticeItem | null {
  if (section === null) return null;
  if (data === null || data.replayed) return null;
  const actor = data.actor;
  if (!actor || actor.id === meId) return null;
  if (!liveSectionsOf(type).includes(section)) return null;
  return { type, title: EVENT_CATALOG[type].title, summary: data.summary ?? '', actor, ids: data.ids };
}

/** Типы, после которых ссылке на сущность некуда вести. */
const GONE_TYPES: ReadonlySet<EventType> = new Set<EventType>([
  'persona.deleted',
  'persona.bulkDeleted',
  'device.deleted',
]);

/**
 * Куда ведёт ссылка уведомления об одном событии: карточка сотрудника или
 * устройство. Нет ссылки — сущность удалена или оператор уже на её карточке.
 */
export function liveNoticeLink(
  item: LiveNoticeItem,
  pathname: string,
): { readonly kind: 'persona' | 'device'; readonly id: string } | null {
  if (GONE_TYPES.has(item.type)) return null;
  const { personaId, deviceId } = item.ids;
  if (personaId) return pathname === `/personas/${personaId}` ? null : { kind: 'persona', id: personaId };
  if (deviceId) return pathname === `/devices/${deviceId}` ? null : { kind: 'device', id: deviceId };
  return null;
}

/** До трёх имён операторов пачки, остальные — числом. */
export function summarizeActors(items: readonly LiveNoticeItem[]): { names: string[]; rest: number } {
  const unique = [...new Set(items.map((item) => item.actor.name))];
  return { names: unique.slice(0, 3), rest: Math.max(0, unique.length - 3) };
}
