import {
  describeAccessEvent,
  NOTIFICATION_MESSAGES,
  personaFullName,
  personaShortName,
  zonedParts,
  type NotificationContent,
  type NotificationPriority,
  type NotificationTrigger,
  type PersonaGender,
} from '@reflex/shared';
import type { CommittedTerminalRow } from '../../../common/events/domain-events.map';

const M = NOTIFICATION_MESSAGES.events;

/** Триггеры событий терминала — их сообщения собирает этот файл (шаг 164). */
export type TerminalTrigger = Extract<
  NotificationTrigger,
  'arrival' | 'departure' | 'passage' | 'denied' | 'unknownPerson' | 'doorAlarm' | 'deviceTamper'
>;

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
 * разметки — экранирует и оформляет транспорт канала. Номера карты нет никогда
 * (ADR-0032, п. 4): ни у сотрудника, ни у неизвестного.
 */
export function formatNotification(event: NotificationEvent, options: FormatOptions): NotificationContent {
  const { trigger, row } = event;
  const definition = describeAccessEvent(row.major, row.minor);
  const time = formatEventTime(row.occurredAt, options.timeZone);
  const place = M.place(event.deviceName, movementOf(event));
  const fio = event.persona ? personaFullName(event.persona) : '';
  const gender = event.persona?.gender ?? 'male';

  const text = ((): { title: string; lines: string[] } => {
    switch (trigger) {
      case 'arrival':
        return { title: M.arrival(fio, gender), lines: [place, time] };
      case 'departure':
        return { title: M.departure(fio, gender), lines: [place, time] };
      case 'passage':
        return { title: M.passage(fio, gender), lines: [place, time] };
      case 'denied':
        return { title: M.denied(fio), lines: [place, definition.title, time] };
      case 'unknownPerson':
        return { title: unknownTitle(row, definition.byCard === true), lines: [place, definition.title, time] };
      case 'doorAlarm':
      case 'deviceTamper':
        return { title: definition.title, lines: [event.deviceName, time] };
    }
  })();

  return {
    icon: M.icons[trigger],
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
  const subject = event.persona
    ? personaShortName(event.persona)
    : trigger === 'unknownPerson'
      ? unknownTitle(row, describeAccessEvent(row.major, row.minor).byCard === true)
      : describeAccessEvent(row.major, row.minor).title;
  const passageLike = trigger === 'arrival' || trigger === 'departure' || trigger === 'passage';
  const moved = row.fromTerritoryId !== null || row.toTerritoryId !== null;
  const where = passageLike && moved ? M.burstTo(event.toName) : M.burstAt(event.deviceName);
  return M.burstLine(hhmm(row.occurredAt, timeZone), passageLike ? null : M.icons[trigger], subject, where);
}

/** «08:57, 13 октября» — в часовом поясе сервера. */
export function formatEventTime(instant: Date, timeZone: string): string {
  const parts = zonedParts(instant, timeZone);
  return M.time(hhmm(instant, timeZone), parts.day, parts.month);
}

/** «08:57». */
export function hhmm(instant: Date, timeZone: string): string {
  const parts = zonedParts(instant, timeZone);
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

function movementOf(event: NotificationEvent): string | null {
  if (event.row.fromTerritoryId === null && event.row.toTerritoryId === null) return null;
  return M.movement(event.fromName, event.toName);
}

/** Неизвестный: имя, под которым он записан в терминале, иначе «карта» или «лицо» — без номера карты. */
function unknownTitle(row: CommittedTerminalRow, byCard: boolean): string {
  const name = row.deviceUserName?.trim();
  if (name) return M.unknownNamed(name);
  return byCard ? M.unknownCard : M.unknownFace;
}
