import { ALL_EVENT_TYPES, EVENT_CATALOG, isTransientEventType, type EventGroup, type EventType } from './catalog';

/**
 * Разделы интерфейса для уведомлений по вкладке (шаг 196, ADR-0036): раздел →
 * группы каталога событий, о которых он уведомляет. Оператор на вкладке видит,
 * что другой оператор сейчас создал, изменил или удалил то, что на ней
 * показано, — и ничего о чужих вкладках.
 *
 * Пустой список — раздел живой сам (журнал, «Кто на объекте», фотоконтроль):
 * строки и кадры появляются на экране сразу, уведомление дублировало бы их.
 *
 * Новый раздел («Гости») — строка здесь и поле `section` у пункта меню
 * (`nav-items.ts`); компоненты не меняются.
 */
export const LIVE_SECTIONS = {
  personas: ['personas'],
  departments: ['departments'],
  positions: ['positions'],
  accessGroups: ['accessGroups'],
  schedules: ['schedules'],
  territories: ['territories'],
  devices: ['devices'],
  users: ['users'],
  reports: ['reports'],
  workTime: ['workTime'],
  notifications: ['notifications'],
  system: ['system'],
  // Экран справочника — шаг 212; до него раздел ни на одной вкладке не открыт.
  intercom: ['intercom'],
  journal: [],
  photoControl: [],
  presence: [],
  remote: [],
} as const satisfies Record<string, readonly EventGroup[]>;

export type LiveSection = keyof typeof LIVE_SECTIONS;

/** Где всплывает тревога двери; на «Фотоконтроле» — рамкой у окна двери, не уведомлением (шаг 198). */
export const DOOR_ALARM_SECTIONS: readonly LiveSection[] = ['journal', 'devices', 'photoControl'];

/** Где всплывает «фото не подошло терминалу». Появятся гости со своими фото — их раздел сюда же. */
export const PHOTO_REJECTION_SECTIONS: readonly LiveSection[] = ['personas'];

/** Действия без изменений — уведомлять не о чем (выгрузка отчёта, видео и разговор через терминал). */
export const LIVE_NOTICE_EXCLUDED: ReadonlySet<EventType> = new Set<EventType>([
  'report.exported',
  'intercom.videoOpened',
  'intercom.talkStarted',
  'intercom.talkEnded',
]);

/**
 * Тип → разделы, посчитано один раз при загрузке модуля: на каждый кадр —
 * один `Map.get`. Транзитные типы — сигналы «перечитай», не действия
 * оператора; группа `auth` (входы и выходы) ни в один раздел не входит.
 */
const SECTIONS_BY_TYPE: ReadonlyMap<EventType, readonly LiveSection[]> = (() => {
  const byGroup = new Map<EventGroup, LiveSection[]>();
  for (const [section, groups] of Object.entries(LIVE_SECTIONS) as [LiveSection, readonly EventGroup[]][]) {
    for (const group of groups) byGroup.set(group, [...(byGroup.get(group) ?? []), section]);
  }
  const result = new Map<EventType, readonly LiveSection[]>();
  for (const type of ALL_EVENT_TYPES) {
    if (isTransientEventType(type) || LIVE_NOTICE_EXCLUDED.has(type)) continue;
    const sections = byGroup.get(EVENT_CATALOG[type].group);
    if (sections) result.set(type, sections);
  }
  return result;
})();

const NO_SECTIONS: readonly LiveSection[] = [];

/** Разделы, в которых уведомляют о событии этого типа; пусто — ни в одном. */
export function liveSectionsOf(type: EventType): readonly LiveSection[] {
  return SECTIONS_BY_TYPE.get(type) ?? NO_SECTIONS;
}
