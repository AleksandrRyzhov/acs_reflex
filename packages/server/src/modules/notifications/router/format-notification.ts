import {
  describeAccessEvent,
  NOTIFICATION_MESSAGES,
  notificationHhmm,
  notificationHhmmss,
  notificationTime,
  personaFullName,
  personaShortName,
  terminalNotificationText,
  unknownPersonTitle,
  type NotificationContent,
  type NotificationPriority,
  type NotificationTrigger,
  type PersonaGender,
  type TerminalNotificationTrigger,
} from '@reflex/shared';
import type { CommittedTerminalRow } from '../../../common/events/domain-events.map';

const M = NOTIFICATION_MESSAGES.events;

/** Триггеры событий терминала — их сообщения собирает этот файл (шаг 164). */
export type TerminalTrigger = TerminalNotificationTrigger;

/** Тревоги идут впереди остальных и не сворачиваются в сводку. */
const ALARM_TRIGGERS: ReadonlySet<NotificationTrigger> = new Set(['doorAlarm', 'deviceTamper', 'unknownPerson']);

export function notificationPriority(trigger: NotificationTrigger): NotificationPriority {
  return ALARM_TRIGGERS.has(trigger) ? 'alarm' : 'normal';
}

export interface NotificationPersona {
  readonly lastName: string;
  readonly firstName: string;
  readonly middleName: string | null;
  readonly gender: PersonaGender;
}

/** Событие с именами — всё, из чего собирается сообщение. Имена ищет маршрутизатор, одним запросом на пакет. */
export interface NotificationEvent {
  readonly trigger: TerminalTrigger;
  readonly row: CommittedTerminalRow;
  readonly deviceName: string;
  /** `null` — сотрудника нет (неизвестный) или он не нашёлся. */
  readonly persona: NotificationPersona | null;
  /** Имена зон направления; `null` — снаружи (или у строки нет направления: обе зоны строки `null`). */
  readonly fromName: string | null;
  readonly toName: string | null;
}

export interface FormatOptions {
  readonly now: Date;
  readonly timeZone: string;
  /** Событие старше этого к моменту обработки — «с опозданием». */
  readonly lateAfterMs: number;
}

/**
 * Триггер + данные → `NotificationContent` (шаг 164): простой текст без
 * разметки — экранирует и оформляет транспорт канала. Сам текст — общий с
 * предпросмотром редактора правила (`terminalNotificationText` в shared, шаг 165).
 * Номера карты нет никогда (ADR-0032, п. 4): ни у сотрудника, ни у неизвестного.
 */
export function formatNotification(event: NotificationEvent, options: FormatOptions): NotificationContent {
  const { trigger, row } = event;
  const moved = row.fromTerritoryId !== null || row.toTerritoryId !== null;
  const text = terminalNotificationText({
    trigger,
    fio: event.persona ? personaFullName(event.persona) : '',
    gender: event.persona?.gender ?? 'male',
    deviceName: event.deviceName,
    movement: moved ? { from: event.fromName, to: event.toName } : null,
    major: row.major,
    minor: row.minor,
    deviceUserName: row.deviceUserName,
    at: row.occurredAt,
    timeZone: options.timeZone,
  });

  return {
    icon: text.icon,
    title: text.title,
    lines: text.lines,
    at: row.occurredAt.toISOString(),
    late: options.now.getTime() - row.occurredAt.getTime() > options.lateAfterMs,
    priority: notificationPriority(trigger),
    trigger,
  };
}

/** Строка сводки всплеска: «14:02 Иванов И. И. → Офис», «14:02 ⛔ Иванов И. И. · Склад». */
export function formatBurstLine(event: NotificationEvent, timeZone: string): string {
  const { trigger, row } = event;
  const definition = describeAccessEvent(row.major, row.minor);
  const subject = event.persona
    ? personaShortName(event.persona)
    : trigger === 'unknownPerson'
      ? unknownPersonTitle(row.deviceUserName, definition.byCard === true)
      : definition.title;
  const passageLike = trigger === 'arrival' || trigger === 'departure' || trigger === 'passage';
  const moved = row.fromTerritoryId !== null || row.toTerritoryId !== null;
  const where = passageLike && moved ? M.burstTo(event.toName) : M.burstAt(event.deviceName);
  return M.burstLine(hhmmss(row.occurredAt, timeZone), passageLike ? null : M.icons[trigger], subject, where);
}

/** В часовом поясе сервера: момент события — «08:57:23, 13 октября» и «08:57:23»; граница сводки — «08:57». */
export const formatEventTime = notificationTime;
export const hhmm = notificationHhmm;
export const hhmmss = notificationHhmmss;

/** Граница сводки через сутки — «08:57, 13 октября»: секунды в диапазоне — шум. */
export function formatRangeTime(instant: Date, timeZone: string): string {
  return notificationTime(instant, timeZone, 'minutes');
}
