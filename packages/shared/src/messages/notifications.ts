import type { NotificationText } from '../notifications/content';
import type { NotificationTrigger } from '../notifications/triggers';
import type { HealthProblem } from '../schemas/health';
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
  /** Ушло позже 5 минут после постановки: связь с каналом пропадала (шаг 186, ADR-0035, п. 5). */
  delayed: 'доставлено с задержкой',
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
    intercomCall: {
      title: 'Вызов с терминала',
      description: 'Сообщение сразу, пока терминал звонит: кто и куда вызывает, а когда на вызов ответили — кто ответил',
    },
    intercomMissed: {
      title: 'Пропущенный вызов',
      description: 'Сообщение, когда на вызов с терминала никто не ответил',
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
  /**
   * Кнопка «Показать пропущенные» под сводкой «за время без связи» в Telegram
   * (шаг 218): подпись кнопки, всплывающий ответ на нажатие и заголовок
   * сообщения-списка, когда пропущенных больше 50.
   */
  missed: {
    button: '📋 Показать пропущенные',
    /** Всплывающий ответ: «Отправляю 12 событий». */
    sending: (count: number): string => `Отправляю ${count} ${pluralizeEvents(count)}`,
    /** Кнопку уже нажали (в группе — другой участник) или список старше 7 дней. */
    unavailable: 'Список уже отправлен или устарел — он хранится 7 дней.',
    /** «Пропущенные события терминала «Склад» (2/5):». */
    listTitle: (device: string, part: number, parts: number): string =>
      `Пропущенные события терминала «${device}» (${part}/${parts}):`,
  },
  /**
   * Сообщения системных триггеров (шаг 168): «все двери», связь терминала,
   * блокировка входа, проблемы сервера. Имя оператора — как в его учётной записи.
   */
  system: {
    /** «🔥 Все двери открыты — Петров А. А., 14:05». */
    doorsIcons: { holdOpen: '🔥', holdClosed: '🔒', normal: '✅' },
    doors: (command: 'holdOpen' | 'holdClosed' | 'normal', actor: string, hhmm: string): string =>
      `${{ holdOpen: 'Все двери открыты', holdClosed: 'Все двери заблокированы', normal: 'Двери в обычном режиме' }[command]} — ${actor}, ${hhmm}`,
    /** «Выполнено на 12 из 13 дверей». */
    doorsDone: (accepted: number, total: number): string => `Выполнено на ${accepted} из ${total} ${pluralizeDoors(total)}`,
    /** Строка о людях на объекте при пожаре; `null` — число узнать не удалось. */
    inside: (count: number | null): string => `На объекте: ${count === null ? 'нет данных.' : `${count} чел.`}`,
    /** «На объекте: 124 чел. Список не сформирован: …» — причина из каталога ошибок. */
    evacuationFailed: (inside: string, reason: string): string => `${inside} Список не сформирован: ${reason}`,
    /** Причина: список не построился за отведённые секунды. */
    evacuationSlow: (seconds: number): string => `не успел за ${seconds} с`,
    /** Оператор команды не найден (учётная запись удалена). */
    unknownActor: 'оператор',
    offlineIcon: '🔌',
    onlineIcon: '✅',
    /** «Терминал «Склад» не на связи 5 мин (с 14:02)». */
    offline: (device: string, duration: string, since: string): string =>
      `Терминал «${device}» не на связи ${duration} (с ${since})`,
    /** «Терминал «Склад» снова на связи (без связи 12 мин)». */
    online: (device: string, duration: string): string => `Терминал «${device}» снова на связи (без связи ${duration})`,
    /** «5 мин», «1 ч 12 мин», «3 ч». */
    duration: (minutes: number): string => {
      if (minutes < 60) return `${minutes} мин`;
      const rest = minutes % 60;
      return rest === 0 ? `${Math.floor(minutes / 60)} ч` : `${Math.floor(minutes / 60)} ч ${rest} мин`;
    },
    loginIcon: '🔐',
    healthIcon: '⚠️',
    healthResolvedIcon: '✅',
    /** «Сервер: мало места на диске». */
    healthProblem: (problem: string): string => `Сервер: ${problem}`,
    /** «Устранено: мало места на диске». */
    healthResolved: (problem: string): string => `Устранено: ${problem}`,
    /** Проблемы сервера в сообщении — по кодам `HEALTH_PROBLEMS`, со строчной буквы. */
    healthProblems: {
      'database.unavailable': 'база данных не отвечает',
      'disk.critical': 'на диске почти не осталось места',
      'disk.low': 'мало места на диске',
      'disk.fillingSoon': 'по прогнозу место на карте памяти кончится меньше чем через месяц',
      'disk.fillingFast': 'по прогнозу место на карте памяти кончится меньше чем через неделю',
      'pinKey.mismatch': 'ключ пин-кодов не совпадает с сохранёнными',
      'deviceKey.mismatch': 'пароли части устройств зашифрованы другим ключом',
      'photoPreview.unavailable': 'не установлена утилита превью фото',
      'clock.untrusted': 'время сервера не подтверждено',
      'clock.suspect': 'часы сервера, похоже, идут неверно',
      'events.partitionsLow': 'журнал событий не подготовлен на следующий месяц',
      'license.restricted': 'лицензия недействительна, ограниченный режим',
      'license.grace': 'оборудование заменено, нужен новый лицензионный ключ',
      'backup.missing': 'резервных копий нет',
      'backup.failed': 'резервное копирование не удалось',
      'backup.stale': 'резервной копии больше двух суток',
      'telegram.unreachable': 'Telegram недоступен больше 15 минут',
      'telegram.keyMismatch': 'токен Telegram-бота зашифрован другим ключом',
      'mail.unreachable': 'почтовый сервер недоступен больше 30 минут',
      'mail.authFailed': 'почтовый сервер не принимает логин или пароль',
      'mail.keyMismatch': 'пароль почты зашифрован другим ключом',
      'intercom.sipNotRegistered': 'терминал на связи не зарегистрирован на SIP-станции',
      'events.archiveFailing': 'автоархив журнала событий не удался',
    } satisfies Record<HealthProblem, string>,
  },
  /**
   * Вызовы домофона (шаг 180): «🔔 Вызов на 5 «Начальник производства» с «Вход в цех»».
   * `number` пустой — у «Центра» не назначен номер: только терминал.
   */
  intercom: {
    callIcon: '🔔',
    missedIcon: '📵',
    answeredIcon: '✅',
    call: (number: string, name: string, device: string): string =>
      number ? `Вызов на ${number} «${name}» с «${device}»` : `Вызов с «${device}»`,
    missed: (number: string, name: string, device: string): string =>
      number ? `Пропущенный вызов на ${number} «${name}» с «${device}»` : `Пропущенный вызов с «${device}»`,
    /** Род учётной записи неизвестен — «Ответил(а)», как в окне звонка. Имя — именительный падеж. */
    answered: (name: string): string => `Ответил(а) ${name}`,
    /** «звонил 30 с». Звонил терминал, а не посетитель — род не зависит от человека. */
    ringed: (seconds: number): string => `Звонил ${seconds} с`,
  },
  /** Данные примера сообщения: предпросмотр в редакторе правила и «Отправить тест» (шаг 165). */
  preview: {
    fio: 'Иванов Иван Иванович',
    device: 'Главный вход',
    zone: 'Офис',
    innerZone: 'Склад',
    /** Оператор в примере «все двери» (шаг 168). */
    operator: 'Петров А. А.',
    /** Пример блокировки входа — тот же текст, что `summary` записи журнала `auth.accountLocked`. */
    login: 'admin',
    /** Номер домофона и его название в примере вызова (шаг 180). */
    intercomNumber: '5',
    intercomName: 'Начальник производства',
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
  /** Проверочное письмо (шаг 169): `POST /mail/settings/test`, мимо получателей. */
  mailTest: {
    subject: 'Проверка почты СКУД «Рефлекс»',
    title: 'Почта настроена',
    body: 'Это проверочное письмо: СКУД «Рефлекс» умеет отправлять почту через этот сервер. Отвечать на него не нужно.',
    sentAt: (time: string): string => `Отправлено: ${time}`,
  },
  /** Письма (шаг 170, ADR-0034): подвал, письмо с кодом, сводка, отчёт. */
  mail: {
    footer: 'Автоматическое письмо СКУД «Рефлекс». Изменить рассылку может администратор системы.',
    /** Кадр приложен к письму; в простом тексте — отсылка к вложению. */
    photo: 'Кадр с камеры терминала',
    photoAttached: 'Кадр с камеры терминала — во вложении.',
    /** Письмо с кодом подтверждения адреса: системное, в обход «только активным». */
    code: {
      /** Заголовок — в журнале отправки; сам код туда не попадает. */
      title: 'Код подтверждения адреса',
      /** «123 456»: так код легче прочитать вслух. */
      format: (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`,
      subject: (code: string): string => `Код подтверждения: ${code}`,
      intro: 'Администратор СКУД «Рефлекс» добавил этот адрес для рассылок. Назовите код администратору.',
      expires: (minutes: number): string => `Код действует ${minutes} минут.`,
      ignore: 'Если вы не ждали письма — просто удалите его.',
    },
    /** Сводка событий правила по почте: одно письмо раз в 5 / 15 / 60 минут. */
    digest: {
      /** «Рефлекс: 23 события, 14:00–14:05» — тема и заголовок письма. */
      subject: (count: number, from: string, to: string): string =>
        `Рефлекс: ${count} ${pluralizeEvents(count)}, ${from}–${to}`,
      rule: (name: string): string => `Правило «${name}»`,
      columns: { time: 'Время', event: 'Событие', door: 'Дверь', direction: 'Направление' },
      /** Кадры в сводку не вкладываются — только отметка. */
      photo: 'есть кадр в журнале',
      more: (count: number): string => `и ещё ${count}`,
    },
    /** Отчёт по расписанию: PDF вложением, номер документа в теле. */
    report: {
      /** «Отчёт «Не пришли сегодня» — 13.10.2026». */
      subject: (title: string, date: string): string => `Отчёт «${title}» — ${date}`,
      attached: (fileName: string): string => `Документ во вложении: ${fileName}`,
      verify: (number: string): string => `Проверить подлинность: ${number}`,
      verifyAt: (url: string): string => `Адрес проверки: ${url}`,
    },
  },
  triggerGroups: [
    { title: 'Люди', triggers: ['arrival', 'departure', 'passage', 'denied'] },
    { title: 'Безопасность', triggers: ['unknownPerson', 'doorAlarm', 'deviceTamper', 'emergency'] },
    { title: 'Система', triggers: ['deviceOffline', 'loginFailures', 'serverHealth'] },
    { title: 'Домофон', triggers: ['intercomCall', 'intercomMissed'] },
  ],
} as const satisfies {
  bot: Record<string, NotificationText>;
  test: NotificationText;
  skipped: (count: number) => NotificationText;
  late: string;
  delayed: string;
  sources: Record<string, string>;
  events: { icons: Partial<Record<NotificationTrigger, string>> } & Record<string, unknown>;
  missed: Record<string, string | ((...args: never[]) => string)>;
  triggers: Record<NotificationTrigger, { title: string; description: string }>;
  system: Record<string, unknown>;
  intercom: Record<string, string | ((...args: never[]) => string)>;
  preview: Record<string, string>;
  ruleTest: Record<string, (value: string) => string>;
  reportSummary: Record<string, string | ((...args: never[]) => string)>;
  mailTest: { subject: string; title: string; body: string; sentAt: (time: string) => string };
  mail: Record<string, unknown>;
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

/** «из 1 двери», «из 21 двери», «из 13 дверей». */
function pluralizeDoors(count: number): string {
  return count % 10 === 1 && count % 100 !== 11 ? 'двери' : 'дверей';
}

function pluralizeMessages(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'сообщение';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'сообщения';
  return 'сообщений';
}
