import { formatEventSummary } from '../events/catalog';
import { EVENT_KINDS, eventKindTitle, type EventKind } from '../events/kinds';
import { NOTIFICATION_MESSAGES } from '../messages/notifications';
import type { HealthProblem } from '../schemas/health';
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
  /** Вид события терминала — название отказа или тревоги из каталога видов. */
  readonly kind: EventKind;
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
  const definition = EVENT_KINDS[data.kind];
  // Неизвестного вида в сообщении не бывает (классификация его не берёт) — код не нужен.
  const title = eventKindTitle(data.kind, null);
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
      return { icon, title: M.denied(data.fio), lines: [place, title, time] };
    case 'unknownPerson':
      return {
        icon,
        title: unknownPersonTitle(data.deviceUserName, definition.byCard === true),
        lines: [place, title, time],
      };
    case 'doorAlarm':
    case 'deviceTamper':
      return { icon, title, lines: [data.deviceName, time] };
  }
}

/** Неизвестный: имя, под которым он записан в терминале, иначе «карта» или «лицо» — без номера карты. */
export function unknownPersonTitle(deviceUserName: string | null, byCard: boolean): string {
  const name = deviceUserName?.trim();
  if (name) return M.unknownNamed(name);
  return byCard ? M.unknownCard : M.unknownFace;
}

/**
 * Момент события — «08:57:23, 13 октября» — в заданном часовом поясе. С секундами:
 * по ним событие находят в журнале и отличают два прохода одной минуты.
 * `minutes` — для границ сводки («с 08:02, 13 октября по 12:31, 14 октября»):
 * там секунды — шум.
 */
export function notificationTime(instant: Date, timeZone: string, precision: 'seconds' | 'minutes' = 'seconds'): string {
  const parts = zonedParts(instant, timeZone);
  const clock = precision === 'seconds' ? notificationHhmmss(instant, timeZone) : notificationHhmm(instant, timeZone);
  return M.time(clock, parts.day, parts.month);
}

/** «08:57» — границы сводок и примерные моменты («не на связи с 14:02»). */
export function notificationHhmm(instant: Date, timeZone: string): string {
  const parts = zonedParts(instant, timeZone);
  return `${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

/** «08:57:23» — момент события в строке сводки и всплеска. */
export function notificationHhmmss(instant: Date, timeZone: string): string {
  const parts = zonedParts(instant, timeZone);
  return `${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Виды событий примера: проход, отказ, чужая карта, взлом двери, вскрытие терминала. */
const PREVIEW_KINDS: Record<TerminalNotificationTrigger, EventKind> = {
  arrival: 'passage.face',
  departure: 'passage.face',
  passage: 'passage.face',
  denied: 'denied.outsideSchedule',
  unknownPerson: 'denied.cardUnknown',
  doorAlarm: 'door.forcedOpen',
  deviceTamper: 'alarm.caseTampered',
};

const S = NOTIFICATION_MESSAGES.system;

/** Команда «все двери», о которой сообщает правило `emergency` (шаг 168); «открыть на миг» — не авария. */
export type DoorsNotificationCommand = 'holdOpen' | 'holdClosed' | 'normal';

/**
 * «🔥 Все двери открыты — Петров А. А., 14:05» + «Выполнено на 12 из 13 дверей»
 * (шаг 168). `extraLines` — строка о людях на объекте при пожаре.
 */
export function doorsNotificationText(data: {
  readonly command: DoorsNotificationCommand;
  readonly actorName: string;
  readonly accepted: number;
  readonly total: number;
  readonly at: Date;
  readonly timeZone: string;
  readonly extraLines?: readonly string[];
}): NotificationTextWithIcon {
  return {
    icon: S.doorsIcons[data.command],
    title: S.doors(data.command, data.actorName, notificationHhmmss(data.at, data.timeZone)),
    lines: [S.doorsDone(data.accepted, data.total), ...(data.extraLines ?? [])],
  };
}

/** «🔌 Терминал «Склад» не на связи 5 мин (с 14:02)» — минуты целые, с момента потери связи. */
export function deviceOfflineText(data: {
  readonly deviceName: string;
  readonly since: Date;
  readonly now: Date;
  readonly timeZone: string;
}): NotificationTextWithIcon {
  const minutes = Math.max(1, Math.floor((data.now.getTime() - data.since.getTime()) / 60_000));
  return {
    icon: S.offlineIcon,
    title: S.offline(data.deviceName, S.duration(minutes), notificationHhmm(data.since, data.timeZone)),
    lines: [],
  };
}

/** «✅ Терминал «Склад» снова на связи (без связи 12 мин)». */
export function deviceOnlineText(data: {
  readonly deviceName: string;
  readonly since: Date;
  readonly backAt: Date;
}): NotificationTextWithIcon {
  const minutes = Math.max(1, Math.round((data.backAt.getTime() - data.since.getTime()) / 60_000));
  return { icon: S.onlineIcon, title: S.online(data.deviceName, S.duration(minutes)), lines: [] };
}

/** «🔐 » + готовый `summary` записи журнала + время (шаг 168). */
export function loginNotificationText(data: {
  readonly summary: string;
  readonly at: Date;
  readonly timeZone: string;
}): NotificationTextWithIcon {
  return { icon: S.loginIcon, title: data.summary, lines: [notificationTime(data.at, data.timeZone)] };
}

/** «⚠️ Сервер: мало места на диске» / «✅ Устранено: мало места на диске». */
export function healthNotificationText(problem: HealthProblem, resolved: boolean): NotificationTextWithIcon {
  const text = S.healthProblems[problem];
  return resolved
    ? { icon: S.healthResolvedIcon, title: S.healthResolved(text), lines: [] }
    : { icon: S.healthIcon, title: S.healthProblem(text), lines: [] };
}

const I = NOTIFICATION_MESSAGES.intercom;

/** Откуда и куда вызов: номер пустой — у «Центра» он не назначен. */
export interface IntercomCallTextData {
  readonly number: string;
  readonly numberName: string;
  readonly deviceName: string;
  readonly at: Date;
  readonly timeZone: string;
}

/** «🔔 Вызов на 5 «Начальник производства» с «Вход в цех»» + время (шаг 180). */
export function intercomCallText(data: IntercomCallTextData): NotificationTextWithIcon {
  return {
    icon: I.callIcon,
    title: I.call(data.number, data.numberName, data.deviceName),
    lines: [notificationTime(data.at, data.timeZone)],
  };
}

/** «📵 Пропущенный вызов на 5 …» + «Звонил 30 с» и время; меньше секунды — без длительности. */
export function intercomMissedText(data: IntercomCallTextData & { readonly ringSeconds: number }): NotificationTextWithIcon {
  return {
    icon: I.missedIcon,
    title: I.missed(data.number, data.numberName, data.deviceName),
    lines: [...(data.ringSeconds >= 1 ? [I.ringed(data.ringSeconds)] : []), notificationTime(data.at, data.timeZone)],
  };
}

/** «✅ Ответил(а) Петров А. А.» + тот же вызов строкой: получатель видит, о каком он. */
export function intercomAnsweredText(data: IntercomCallTextData & { readonly byName: string }): NotificationTextWithIcon {
  return {
    icon: I.answeredIcon,
    title: I.answered(data.byName),
    lines: [I.call(data.number, data.numberName, data.deviceName), notificationTime(data.at, data.timeZone)],
  };
}

export interface NotificationPreviewOptions {
  /** Дверь примера — первая выбранная в правиле; `null` — «Главный вход». */
  readonly deviceName: string | null;
  readonly at: Date;
  readonly timeZone: string;
  /** Порог «не на связи» правила; не задан — 5 минут. */
  readonly offlineMinutes?: number;
}

/**
 * Пример сообщения правила (шаг 165): предпросмотр в редакторе и «Отправить
 * тест». Тот же текст, что у настоящего события, на данных примера — «Иванов
 * Иван Иванович», «Главный вход»; у системных триггеров (шаг 168) — пожар,
 * «не на связи» с порогом правила, блокировка входа, мало места на диске.
 */
export function formatNotificationPreview(
  trigger: NotificationTrigger,
  options: NotificationPreviewOptions,
): NotificationTextWithIcon {
  const sample = NOTIFICATION_MESSAGES.preview;
  switch (trigger) {
    case 'emergency':
      return doorsNotificationText({
        command: 'holdOpen',
        actorName: sample.operator,
        accepted: 12,
        total: 13,
        at: options.at,
        timeZone: options.timeZone,
        extraLines: [S.inside(124)],
      });
    case 'deviceOffline': {
      const minutes = options.offlineMinutes ?? 5;
      return deviceOfflineText({
        deviceName: options.deviceName ?? sample.device,
        since: new Date(options.at.getTime() - minutes * 60_000),
        now: options.at,
        timeZone: options.timeZone,
      });
    }
    case 'loginFailures':
      return loginNotificationText({
        summary: formatEventSummary('auth.accountLocked', { login: sample.login }),
        at: options.at,
        timeZone: options.timeZone,
      });
    case 'serverHealth':
      return healthNotificationText('disk.low', false);
    case 'intercomCall':
    case 'intercomMissed': {
      const call = {
        number: sample.intercomNumber,
        numberName: sample.intercomName,
        deviceName: options.deviceName ?? sample.device,
        at: options.at,
        timeZone: options.timeZone,
      };
      return trigger === 'intercomCall' ? intercomCallText(call) : intercomMissedText({ ...call, ringSeconds: 60 });
    }
  }
  const kind = PREVIEW_KINDS[trigger];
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
    kind,
    deviceUserName: null,
    at: options.at,
    timeZone: options.timeZone,
  });
}
