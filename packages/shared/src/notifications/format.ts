import { describeAccessEvent } from '../events/access-catalog';
import { NOTIFICATION_MESSAGES } from '../messages/notifications';
import type { PersonaGender } from '../schemas/persona';
import { zonedParts } from '../time/zoned';
import type { NotificationText } from './content';
import type { NotificationTrigger } from './triggers';

const M = NOTIFICATION_MESSAGES.events;

/** Триггеры событий терминала — их текст собирает `terminalNotificationText` (шаг 164). */
export type TerminalNotificationTrigger = Extract<
  NotificationTrigger,
  'arrival' | 'departure' | 'passage' | 'denied' | 'unknownPerson' | 'doorAlarm' | 'deviceTamper'
>;

const TERMINAL_TRIGGERS: ReadonlySet<NotificationTrigger> = new Set<TerminalNotificationTrigger>([
  'arrival',
  'departure',
  'passage',
  'denied',
  'unknownPerson',
  'doorAlarm',
  'deviceTamper',
]);

export function isTerminalNotificationTrigger(trigger: NotificationTrigger): trigger is TerminalNotificationTrigger {
  return TERMINAL_TRIGGERS.has(trigger);
}

/** Текст сообщения без разметки: значок, заголовок, строки ниже. */
export interface NotificationTextWithIcon extends NotificationText {
  readonly icon: string;
  readonly lines: readonly string[];
}

/** Всё, из чего собирается текст сообщения о событии терминала. Имена уже найдены. */
export interface TerminalNotificationData {
  readonly trigger: TerminalNotificationTrigger;
  /** ФИО сотрудника; пустая строка — сотрудника нет (неизвестный, тревога). */
  readonly fio: string;
  readonly gender: PersonaGender;
  readonly deviceName: string;
  /** Направление прохода: имена зон, `null` — снаружи; вся пара `null` — у строки нет направления. */
  readonly movement: { readonly from: string | null; readonly to: string | null } | null;
  /** Код события терминала — название отказа или тревоги из каталога. */
  readonly major: number;
  readonly minor: number;
  /** Имя, под которым человек записан в самом терминале (неизвестный). */
  readonly deviceUserName: string | null;
  readonly at: Date;
  readonly timeZone: string;
}

/**
 * Текст сообщения о событии терминала (шаг 164) — одна функция для сервера
 * (`formatNotification`) и предпросмотра в редакторе правила (шаг 165).
 * Простой текст: разметку добавляет транспорт канала. Номера карты нет никогда
 * (ADR-0032, п. 4).
 */
export function terminalNotificationText(data: TerminalNotificationData): NotificationTextWithIcon {
  const definition = describeAccessEvent(data.major, data.minor);
  const time = notificationTime(data.at, data.timeZone);
  const movement = data.movement === null ? null : M.movement(data.movement.from, data.movement.to);
  const place = M.place(data.deviceName, movement);
  const icon = M.icons[data.trigger];

  switch (data.trigger) {
    case 'arrival':
      return { icon, title: M.arrival(data.fio, data.gender), lines: [place, time] };
    case 'departure':
      return { icon, title: M.departure(data.fio, data.gender), lines: [place, time] };
    case 'passage':
      return { icon, title: M.passage(data.fio, data.gender), lines: [place, time] };
    case 'denied':
      return { icon, title: M.denied(data.fio), lines: [place, definition.title, time] };
    case 'unknownPerson':
      return {
        icon,
        title: unknownPersonTitle(data.deviceUserName, definition.byCard === true),
        lines: [place, definition.title, time],
      };
    case 'doorAlarm':
    case 'deviceTamper':
      return { icon, title: definition.title, lines: [data.deviceName, time] };
  }
}

/** Неизвестный: имя, под которым он записан в терминале, иначе «карта» или «лицо» — без номера карты. */
export function unknownPersonTitle(deviceUserName: string | null, byCard: boolean): string {
  const name = deviceUserName?.trim();
  if (name) return M.unknownNamed(name);
  return byCard ? M.unknownCard : M.unknownFace;
}

/** «08:57, 13 октября» — в заданном часовом поясе. */
export function notificationTime(instant: Date, timeZone: string): string {
  const parts = zonedParts(instant, timeZone);
  return M.time(notificationHhmm(instant, timeZone), parts.day, parts.month);
}

/** «08:57». */
export function notificationHhmm(instant: Date, timeZone: string): string {
  const parts = zonedParts(instant, timeZone);
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

/** Коды событий примера: проход, отказ, чужая карта, взлом двери, вскрытие терминала. */
const PREVIEW_CODES: Record<TerminalNotificationTrigger, readonly [major: number, minor: number]> = {
  arrival: [0x5, 0x4b],
  departure: [0x5, 0x4b],
  passage: [0x5, 0x4b],
  denied: [0x5, 0x07],
  unknownPerson: [0x5, 0x09],
  doorAlarm: [0x5, 0x1b],
  deviceTamper: [0x1, 0x404],
};

export interface NotificationPreviewOptions {
  /** Дверь примера — первая выбранная в правиле; `null` — «Главный вход». */
  readonly deviceName: string | null;
  readonly at: Date;
  readonly timeZone: string;
}

/**
 * Пример сообщения правила (шаг 165): предпросмотр в редакторе и «Отправить
 * тест». Тот же текст, что у настоящего события, на данных примера — «Иванов
 * Иван Иванович», «Главный вход». У системных триггеров (шаг 168) своего
 * текста пока нет — название и описание из каталога.
 */
export function formatNotificationPreview(
  trigger: NotificationTrigger,
  options: NotificationPreviewOptions,
): NotificationTextWithIcon {
  const sample = NOTIFICATION_MESSAGES.preview;
  if (!isTerminalNotificationTrigger(trigger)) {
    const { title, description } = NOTIFICATION_MESSAGES.triggers[trigger];
    return { icon: sample.systemIcon, title, lines: [description] };
  }
  const [major, minor] = PREVIEW_CODES[trigger];
  const movement =
    trigger === 'arrival'
      ? { from: null, to: sample.zone }
      : trigger === 'departure'
        ? { from: sample.zone, to: null }
        : trigger === 'passage'
          ? { from: sample.zone, to: sample.innerZone }
          : null;
  return terminalNotificationText({
    trigger,
    fio: sample.fio,
    gender: 'male',
    deviceName: options.deviceName ?? sample.device,
    movement,
    major,
    minor,
    deviceUserName: null,
    at: options.at,
    timeZone: options.timeZone,
  });
}
