import type { NotificationText } from '../notifications/content';
import type { NotificationTrigger } from '../notifications/triggers';
import type { PersonaGender } from '../schemas/persona';

/**
 * Тексты рассылок (этап 5, ADR-0032, ADR-0034) — их видит человек в чате или в
 * письме, поэтому они в словаре, как и тексты интерфейса. Тексты общие для
 * каналов и простые: разметку (Telegram-HTML, письмо) и экранирование добавляет
 * транспорт (шаг 162).
 */
export const NOTIFICATION_MESSAGES = {
  /** Ответы бота Telegram (шаг 160): заголовок — жирной первой строкой. */
  bot: {
    /** `/start <код>` принят: чат ждёт подтверждения администратора. */
    linkRequested: { title: 'Запрос отправлен, дождитесь подтверждения администратора системы.' },
    /** Код верный, но этот чат уже подключён как другой получатель. */
    alreadyLinked: { title: 'Чат уже подключён к рассылке СКУД «Рефлекс».' },
    /** Код неверный или срок ссылки истёк. */
    linkInvalid: { title: 'Ссылка устарела или неверна — попросите новую у администратора системы.' },
    /** `/stop` от подключённого чата. */
    stopped: {
      title: 'Рассылка остановлена.',
      lines: ['Чтобы снова получать сообщения, попросите у администратора новую ссылку.'],
    },
    /** `/help` и `/start` без кода. */
    help: {
      title: 'Это бот рассылок СКУД «Рефлекс»: он присылает сообщения о событиях на объекте.',
      lines: [
        'Чтобы подключиться, откройте ссылку, которую выдал администратор системы, и нажмите «Start». ' +
          'Ссылка действует 15 минут.',
        '/stop — остановить рассылку в этот чат.',
      ],
    },
    /** Администратор подтвердил подключение. */
    confirmed: { title: 'Чат подключён к СКУД «Рефлекс».' },
    /** Администратор отклонил подключение. */
    rejected: { title: 'Подключение отклонено.' },
  },
  /** `POST /notification-recipients/:id/test`. */
  test: { title: 'Проверка связи с СКУД «Рефлекс»' },
  /** Очередь получателя переполнена: старые сообщения выброшены (шаг 162). */
  skipped: (count: number): NotificationText => ({
    title: `Пропущено ${count} ${pluralizeMessages(count)} из-за перегрузки`,
  }),
  /** Событие пришло позже, чем случилось (догон после офлайна терминала). */
  late: 'с опозданием',
  /** Подписи источников в журнале отправки. */
  sources: {
    system: 'Система',
    test: 'Проверка связи',
  },
  /** Триггеры правил (шаг 163, `NOTIFICATION_TRIGGERS`): название и описание для редактора правила. */
  triggers: {
    arrival: {
      title: 'Приход на объект',
      description: 'Сообщение, когда сотрудник входит на объект снаружи — первым проходом через внешнюю дверь',
    },
    departure: {
      title: 'Уход с объекта',
      description: 'Сообщение, когда сотрудник выходит наружу через внешнюю дверь',
    },
    passage: {
      title: 'Проход',
      description: 'Сообщение о каждом состоявшемся проходе сотрудника через любую дверь',
    },
    denied: {
      title: 'Отказ в доступе',
      description: 'Сообщение, когда терминал не пропустил сотрудника',
    },
    unknownPerson: {
      title: 'Неизвестная карта или лицо',
      description: 'Сообщение, когда терминал отказал человеку, которого нет в системе: чужая карта, неизвестное лицо',
    },
    doorAlarm: {
      title: 'Тревога двери',
      description: 'Сообщение о взломе двери и о двери, открытой дольше положенного',
    },
    deviceTamper: {
      title: 'Вскрытие терминала',
      description: 'Сообщение о вскрытии корпуса терминала и других его тревогах, кроме тревог двери',
    },
    deviceOffline: {
      title: 'Терминал не на связи',
      description: 'Сообщение, когда терминал не на связи дольше заданного времени, и когда связь вернулась',
    },
    emergency: {
      title: 'Все двери: пожар и блокировка',
      description: 'Сообщение, когда все двери открыты (пожарная тревога), заблокированы или возвращены в обычный режим',
    },
    loginFailures: {
      title: 'Подозрительные входы',
      description: 'Сообщение, когда вход в систему заблокирован после нескольких неудачных попыток',
    },
    serverHealth: {
      title: 'Проблемы сервера',
      description: 'Сообщение о проблемах сервера: место на диске, часы, лицензия, связь с Telegram',
    },
  },
  /**
   * Сообщения правил о событиях терминала (шаг 164). ФИО — в именительном
   * падеже, глагол — по полу сотрудника. Номера карты нет никогда (ADR-0032, п. 4).
   */
  events: {
    icons: {
      arrival: '🟢',
      departure: '⚪',
      passage: '🔹',
      denied: '⛔',
      unknownPerson: '❓',
      doorAlarm: '🚨',
      deviceTamper: '🛠',
    },
    arrival: (fio: string, gender: PersonaGender): string => `${fio} ${gender === 'female' ? 'пришла' : 'пришёл'}`,
    departure: (fio: string, gender: PersonaGender): string => `${fio} ${gender === 'female' ? 'ушла' : 'ушёл'}`,
    passage: (fio: string, gender: PersonaGender): string => `${fio} ${gender === 'female' ? 'прошла' : 'прошёл'}`,
    denied: (fio: string): string => `${fio}: отказ в доступе`,
    /** Отказ человеку не из системы: карта, лицо — или имя, под которым он записан в самом терминале. */
    unknownCard: 'Неизвестная карта',
    unknownFace: 'Неизвестное лицо',
    unknownNamed: (name: string): string => `${name} — нет в системе`,
    /** «Главный вход · Снаружи → Офис»; без направления — только дверь. */
    place: (device: string, movement: string | null): string => (movement === null ? device : `${device} · ${movement}`),
    movement: (from: string | null, to: string | null): string => `${from ?? OUTSIDE} → ${to ?? OUTSIDE}`,
    /** «08:57, 13 октября». */
    time: (hhmm: string, day: number, month: number): string => `${hhmm}, ${day} ${MONTHS_GENITIVE[month - 1]}`,
    /** Строка сводки всплеска: «14:02 Иванов И. И. → Офис», «14:02 ⛔ Иванов И. И. · Склад». */
    burstLine: (hhmm: string, icon: string | null, subject: string, where: string): string =>
      `${hhmm} ${icon === null ? '' : `${icon} `}${subject} ${where}`,
    /** «→ Офис» — куда прошёл; без направления — «· дверь». */
    burstTo: (to: string | null): string => `→ ${to ?? OUTSIDE}`,
    burstAt: (device: string): string => `· ${device}`,
    /** Заголовок сводки всплеска: «Проходы 14:02–14:03 (23):». */
    burstTitle: (passagesOnly: boolean, from: string, to: string, count: number): string =>
      `${passagesOnly ? 'Проходы' : 'События'} ${from}–${to} (${count}):`,
    burstBullet: (line: string): string => `• ${line}`,
    burstMore: (count: number): string => `и ещё ${count}`,
    /** Старые события после офлайна терминала — одной сводкой. */
    offline: (count: number, device: string, from: string, to: string): string =>
      `Получено ${count} ${pluralizeEvents(count)} терминала «${device}» за время без связи (${from}–${to})`,
    offlineIcon: '⏱',
  },
  /** Данные примера сообщения: предпросмотр в редакторе правила и «Отправить тест» (шаг 165). */
  preview: {
    fio: 'Иванов Иван Иванович',
    device: 'Главный вход',
    zone: 'Офис',
    innerZone: 'Склад',
    /** Значок системных триггеров, пока у них нет своего текста (шаг 168). */
    systemIcon: '🔔',
  },
  /** `POST /notification-rules/:id/test` (шаг 165): пример сообщения правила с пометкой «Тест». */
  ruleTest: {
    title: (title: string): string => `Тест · ${title}`,
    line: (rule: string): string => `Пример сообщения правила «${rule}»`,
    source: (rule: string): string => `Тест правила «${rule}»`,
  },
  /**
   * Отчёты по расписанию (шаг 166): подпись-сводка к документу — заголовок,
   * подзаголовок отчёта, показатели и первые строки первого раздела.
   */
  reportSummary: {
    icon: '📊',
    noData: 'Нет данных',
    /** Показатель отчёта: «Не пришли: 3». */
    kpi: (label: string, value: string): string => `${label}: ${value}`,
    row: (text: string): string => `• ${text}`,
    more: (count: number): string => `и ещё ${count}`,
    /** Строка подзаголовка отчёта «на сейчас», построенного позже планового момента. */
    late: (hhmm: string): string => `Сформирован с опозданием в ${hhmm}`,
    /** Подпись источника в журнале отправки. */
    source: (name: string): string => `Рассылка «${name}»`,
  },
  /** Группы триггеров в редакторе правила — по порядку на экране. */
  triggerGroups: [
    { title: 'Люди', triggers: ['arrival', 'departure', 'passage', 'denied'] },
    { title: 'Безопасность', triggers: ['unknownPerson', 'doorAlarm', 'deviceTamper', 'emergency'] },
    { title: 'Система', triggers: ['deviceOffline', 'loginFailures', 'serverHealth'] },
  ],
} as const satisfies {
  bot: Record<string, NotificationText>;
  test: NotificationText;
  skipped: (count: number) => NotificationText;
  late: string;
  sources: Record<string, string>;
  events: { icons: Partial<Record<NotificationTrigger, string>> } & Record<string, unknown>;
  triggers: Record<NotificationTrigger, { title: string; description: string }>;
  preview: Record<string, string>;
  ruleTest: Record<string, (value: string) => string>;
  reportSummary: Record<string, string | ((...args: never[]) => string)>;
  triggerGroups: readonly { title: string; triggers: readonly NotificationTrigger[] }[];
};

/** «Снаружи» — не зона, а `NULL` (ADR-0025, п. 1). */
const OUTSIDE = 'Снаружи';

const MONTHS_GENITIVE = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
] as const;

function pluralizeEvents(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'событие';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'события';
  return 'событий';
}

function pluralizeMessages(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'сообщение';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'сообщения';
  return 'сообщений';
}
