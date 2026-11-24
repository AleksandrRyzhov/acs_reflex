/**
 * Тексты интерфейса на русском — единственный источник правды.
 *
 * В компонентах русских строк быть не должно: иначе текст, который видит
 * пользователь, размазан по разметке, его невозможно вычитать целиком
 * и нельзя согласовать формулировки между экранами.
 *
 * Правила:
 *  - ключ на английском, структура по экранам: `common`, `<экран>`;
 *  - подстановки — функцией, а не конкатенацией на месте использования;
 *  - сообщения об ошибках сюда НЕ попадают: они приходят с сервера готовыми
 *    в поле `message` контрактного формата (см. errors/codes.ts), и
 *    дублировать их на клиенте означало бы расхождение UI и внешнего API.
 *
 * Секции лежат по файлам экранов (`common.ts`, `devices.ts`, …), подстановки и
 * склонения — в `format.ts`, закрытые общие помощники — в `internal.ts`.
 */

import {
  commonMessages,
  routingMessages,
  headerMessages,
  sseMessages,
  navMessages,
  serverClockMessages,
  weekdaysMessages,
  notifyMessages,
  liveNoticesMessages,
} from './common';
import { homeMessages } from './home';
import {
  loginMessages,
  sessionsMessages,
  activationMessages,
  setupMessages,
  licenseMessages,
  usersMessages,
} from './auth';
import { journalMessages, doorAlarmMessages, photoControlMessages, presenceMessages } from './journal';
import { reportsMessages, verifyMessages } from './reports';
import { systemMessages } from './system';
import { devicesMessages } from './devices';
import {
  positionsMessages,
  territoriesMessages,
  departmentsMessages,
  schedulesMessages,
  accessGroupsMessages,
} from './directories';
import { workTimeMessages } from './work-time';
import {
  personasMessages,
  personaFormMessages,
  personaIdentifiersMessages,
  terminalCaptureMessages,
  cardSearchMessages,
  photoCheckMessages,
  personaCardMessages,
  personaHistoryMessages,
  personaFiltersMessages,
  personaBulkMessages,
  personaTrashMessages,
} from './personas';
import { notificationsMessages } from './notifications';
import { intercomMessages } from './intercom';

export const UI_MESSAGES = {
  common: commonMessages,
  routing: routingMessages,
  header: headerMessages,
  sse: sseMessages,
  home: homeMessages,
  login: loginMessages,
  sessions: sessionsMessages,
  activation: activationMessages,
  setup: setupMessages,
  license: licenseMessages,
  users: usersMessages,
  journal: journalMessages,
  doorAlarm: doorAlarmMessages,
  photoControl: photoControlMessages,
  presence: presenceMessages,
  reports: reportsMessages,
  verify: verifyMessages,
  nav: navMessages,
  system: systemMessages,
  devices: devicesMessages,
  serverClock: serverClockMessages,
  positions: positionsMessages,
  territories: territoriesMessages,
  departments: departmentsMessages,
  weekdays: weekdaysMessages,
  schedules: schedulesMessages,
  workTime: workTimeMessages,
  accessGroups: accessGroupsMessages,
  personas: personasMessages,
  personaForm: personaFormMessages,
  personaIdentifiers: personaIdentifiersMessages,
  terminalCapture: terminalCaptureMessages,
  cardSearch: cardSearchMessages,
  photoCheck: photoCheckMessages,
  personaCard: personaCardMessages,
  personaHistory: personaHistoryMessages,
  notify: notifyMessages,
  liveNotices: liveNoticesMessages,
  personaFilters: personaFiltersMessages,
  personaBulk: personaBulkMessages,
  personaTrash: personaTrashMessages,
  notifications: notificationsMessages,
  intercom: intercomMessages,
} as const;

export * from './format';
