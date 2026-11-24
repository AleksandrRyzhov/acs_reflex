/** Тексты интерфейса — секции `notifications`. Правила словаря — `ui/index.ts`. */

import { pluralForm } from './internal';

/** Раздел «Рассылки» (этап 5): экран — шаг 161; тексты сервера для аудита — внизу секции. */
export const notificationsMessages = {
  title: 'Рассылки',
  subtitle: 'Сообщения о событиях системы в Telegram и на почту',
  tabRules: 'Правила',
  tabRecipients: 'Получатели',
  tabBot: 'Бот',
  tabMail: 'Почта',
  tabDeliveries: 'Отчёты по расписанию',
  tabLog: 'Журнал отправки',
  /** Состояние каналов доставки и «Отправить сейчас» (шаг 191). */
  delivery: {
    title: 'Доставка',
    queueEmpty: 'Очередь пуста',
    queuedSince: (count: number, time: string | null) =>
      `Отправляется: ${count}${time ? ` · самое старое — ${time}` : ''}`,
    pausedSince: (time: string | null) => (time ? `Нет связи с ${time}` : 'Нет связи'),
    inQueue: (count: number) => `В очереди: ${count}`,
    nextAttempt: (time: string) => `следующая попытка в ${time}`,
    retryNow: 'Отправить сейчас',
    keepsTrying: 'Сообщения не пропадут: система повторяет сама и отправит всё, как только связь вернётся',
    retryOk: (count: number) =>
      count > 0 ? `Связь есть — отправляем ${count} ${pluralizeMessages(count)}` : 'Связь есть, очередь пуста',
    retryFailed: (reason: string) => `Связи по-прежнему нет: ${reason}`,
    /** Строка над плашками журнала: «Telegram: нет связи с 14:02, ждут 37». */
    logPaused: (channel: string, time: string | null, count: number) =>
      `${channel}: нет связи${time ? ` с ${time}` : ''}, ${pluralForm(count, 'ждёт', 'ждут', 'ждут')} ${count}`,
  },
  /** Вкладка «Отчёты по расписанию» и шторка рассылки (шаг 167). */
  deliveries: {
    create: 'Новая рассылка',
    columnName: 'Название',
    columnReport: 'Отчёт',
    columnWhen: 'Когда',
    columnWho: 'Кому',
    columnNext: 'Следующая',
    columnLast: 'Прошлая',
    columnEnabled: 'Включено',
    runNow: 'Отправить сейчас',
    runQueued: 'Отчёт формируется и будет отправлен — итог появится в журнале отправки',
    runNeedsSave: 'Сначала сохраните изменения',
    edit: 'Изменить',
    delete: 'Удалить',
    enabledLabel: (name: string) => `Рассылка «${name}» включена`,
    empty: 'Отчётов по расписанию пока нет',
    emptyHint:
      'Например: «Каждое утро в 9:30 — кто не пришёл» директору или «1-го числа — табель за прошлый месяц» бухгалтерии',
    lastOk: 'отправлено',
    lastFailed: 'ошибка',
    lastSkipped: 'пропущено: сервер был выключен',
    lastNever: 'ещё не было',
    nextOff: 'выключена',
    ownerHint: (name: string) => `Отчёт строится с правами владельца: ${name}`,
    created: 'Рассылка создана',
    updated: 'Рассылка сохранена',
    deleted: 'Рассылка удалена',
    toggled: (enabled: boolean) => (enabled ? 'Рассылка включена' : 'Рассылка выключена'),
    confirmDeleteTitle: 'Удалить рассылку?',
    confirmDeleteMessage: (name: string) => `Рассылка «${name}» будет удалена — отчёт по ней перестанет приходить.`,
    /** Шторка рассылки. */
    drawerNew: 'Новая рассылка',
    drawerSubtitle: 'Какой отчёт, когда и кому присылать',
    sectionName: 'Название',
    namePlaceholder: 'Например, «Не пришли — директору»',
    sectionReport: 'Отчёт',
    preset: 'Сохранённый отчёт',
    presetPlaceholder: 'Выберите отчёт',
    presetRequired: 'Выберите отчёт',
    presetHint: 'Отчёт строится с вашими правами на момент отправки',
    noPresets: 'Сохранённых отчётов пока нет.',
    noPresetsLink: 'Сохраните отчёт на экране «Отчёты»',
    foreignOwner: (name: string) =>
      `Владелец рассылки — ${name}: отчёт строится с правами владельца. Чтобы изменить рассылку, выберите свой ` +
      'сохранённый отчёт — рассылка перейдёт к вам и будет строиться с вашими правами.',
    sectionWhen: 'Когда',
    frequency: 'Частота',
    frequencyDaily: 'По дням недели',
    frequencyMonthly: 'Раз в месяц',
    weekdays: 'Дни недели',
    weekdaysWorking: 'Будни',
    weekdaysAll: 'Каждый день',
    weekdaysRequired: 'Выберите хотя бы один день недели',
    dayOfMonth: 'День месяца',
    dayOfMonthHint: '29–31 бывают не в каждом месяце',
    time: 'Время',
    timeHint: 'По часам сервера',
    sectionFormat: 'Что прислать',
    formats: {
      both: {
        title: 'PDF и сводка (рекомендуется)',
        description: 'Документ с номером и QR-кодом, в подписи — главные цифры',
      },
      pdf: { title: 'Только PDF', description: 'Документ с номером и QR-кодом, без сводки' },
      summary: {
        title: 'Только сводка в тексте',
        description: 'Главные цифры и первые строки отчёта сообщением, без документа',
      },
    },
    sectionRecipients: 'Кому',
    recipients: 'Получатели',
    recipientsPlaceholder: 'Выберите получателей',
    emailPdfHint: 'Почтой придёт PDF вложением',
    /**
     * Когда уходит рассылка: «по будням в 09:30», «каждый день в 09:30»,
     * «пн, ср, пт в 09:30», «1-го числа в 08:00».
     */
    deliveryWhen: (p: {
      frequency: 'daily' | 'monthly';
      weekdays: readonly number[];
      dayOfMonth: number | null;
      time: string;
    }): string => {
      if (p.frequency === 'monthly') return `${p.dayOfMonth ?? '?'}-го числа в ${p.time}`;
      const days = [...p.weekdays].sort((a, b) => a - b).join(',');
      if (days === '') return '—';
      if (days === '1,2,3,4,5,6,7') return `каждый день в ${p.time}`;
      if (days === '1,2,3,4,5') return `по будням в ${p.time}`;
      if (days === '6,7') return `по выходным в ${p.time}`;
      const short = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
      return `${[...p.weekdays].sort((a, b) => a - b).map((day) => short[day - 1]).join(', ')} в ${p.time}`;
    },
    /**
     * Момент запуска относительно «сейчас» (местное время браузера):
     * «сегодня в 09:30», «завтра в 09:30», «вчера в 09:30», «пт, 24 октября в 09:30».
     */
    nextRunLabel: (at: Date, now: Date = new Date()): string => {
      const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
      const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
      const days = Math.round((dayStart(at) - dayStart(now)) / 86_400_000);
      if (days === 0) return `сегодня в ${time}`;
      if (days === 1) return `завтра в ${time}`;
      if (days === -1) return `вчера в ${time}`;
      const date = at.toLocaleDateString('ru-RU', {
        weekday: 'short',
        day: 'numeric',
        month: 'long',
        ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
      });
      return `${date} в ${time}`;
    },
  },
  /** Вкладка «Журнал отправки» (шаг 167). */
  log: {
    statSent: 'Отправлено',
    statQueued: 'В очереди',
    statFailed: 'Ошибок',
    statDropped: 'Выброшено',
    statsHint:
      'Счётчики — с запуска сервера. Журнал хранится в памяти: после перезапуска сервера начинается заново. ' +
      'Неотправленные сообщения хранятся в базе и переживают перезапуск сервера',
    onlyErrors: 'Только ошибки',
    search: 'Поиск по получателю',
    columnTime: 'Время',
    columnRecipient: 'Получатель',
    columnSource: 'Источник',
    columnWhat: 'Что',
    columnOutcome: 'Итог',
    columnReason: 'Причина',
    /** Источник «правило» — в записи только имя правила. */
    ruleSource: (name: string) => `Правило «${name}»`,
    outcomes: {
      sent: 'отправлено',
      retrying: 'повтор',
      dropped: 'не отправлено',
      failed: 'ошибка',
    },
    empty: 'Журнал пуст',
    emptyHint: 'Здесь появится каждое сообщение, которое сервер отправил или не смог отправить',
    notFound: 'Ничего не найдено',
    /** Причины очереди и канала по коду записи (`DeliveryErrorCode`); код из `ERROR_CATALOG` — его шаблоном. */
    reasons: {
      recipientInactive: 'получатель не подключён',
      channelNotConfigured: 'канал не настроен',
      channelOff: 'бот выключен или не настроен',
      channelUnavailable: 'нет связи с сервером канала',
      overflow: 'перегрузка — сообщение пропущено',
      overloaded: 'очередь переполнена — сообщение пропущено',
      recipientGone: 'получатель отключился — сообщение пропущено',
      shutdown: 'сервер остановлен',
      duplicate: 'уже отправлено по другому правилу',
      noDoorOutcome: 'проход по датчику не подтвердился',
      clockUntrusted: 'отложено: часы сервера не подтверждены',
      noChat: 'чат не подключён',
      // Почта (шаг 170).
      mailOff: 'почта выключена или не настроена',
      noAddress: 'адрес почты не задан',
      auth: 'почтовый сервер не принял логин или пароль',
      certificate: 'сертификат почтового сервера не принят',
    } as Record<string, string>,
    /** Коды ответа канала — у Telegram и почты одни и те же коды значат разное (шаг 171). */
    channelReasons: {
      telegram: {
        network: 'нет связи с Telegram',
        timeout: 'Telegram не ответил вовремя',
        '400': 'Telegram отклонил сообщение',
        '401': 'токен бота отозван',
        '403': 'бот заблокирован',
        '429': 'слишком частые сообщения — повтор позже',
      } as Record<string, string>,
      email: {
        network: 'нет связи с почтовым сервером',
        timeout: 'почтовый сервер не ответил вовремя',
        '530': 'почтовый сервер не принял логин или пароль',
        '534': 'почтовый сервер не принял логин или пароль',
        '535': 'почтовый сервер не принял логин или пароль',
        '550': 'почтовый сервер ответил, что такого адреса нет',
        '551': 'почтовый сервер ответил, что такого адреса нет',
        '552': 'письмо слишком большое для ящика получателя',
        '553': 'адрес не принят почтовым сервером',
      } as Record<string, string>,
    },
    /**
     * Код без своего текста: Telegram 5xx — «сбой Telegram»; почта 4xx — временный
     * отказ, 5xx — письмо отклонено; прочее — «ошибка N».
     */
    unknownReason: (code: string, channel: 'telegram' | 'email' | null = 'telegram'): string => {
      if (channel === 'email') {
        if (/^4\d\d$/.test(code)) return `почтовый сервер временно не принимает письма (${code})`;
        if (/^5\d\d$/.test(code)) return `почтовый сервер отклонил письмо (${code})`;
        return `ошибка ${code}`;
      }
      return /^5\d\d$/.test(code) ? `сбой на стороне Telegram (${code})` : `ошибка ${code}`;
    },
    columnChannel: 'Канал',
    channelFilter: 'Канал',
    channelAll: 'Все каналы',
    /** Разбивка счётчика плашки по каналам: «Telegram 12 · почта 3». */
    channelBreakdown: (telegram: number, email: number): string => `Telegram ${telegram} · почта ${email}`,
  },
  /** Вкладка «Правила» и редактор правила (шаг 165). */
  rules: {
    create: 'Новое правило',
    /** Меню шаблонов (шаг 168): название правила и события заполнены, получатели — нет. */
    fromTemplate: 'Из шаблона',
    templates: {
      fire: 'Пожарная тревога — эвакуационный список',
      offline: 'Терминалы не на связи',
      logins: 'Безопасность входа',
      server: 'Проблемы сервера',
      arrivals: 'Приход и уход сотрудника',
      intercom: 'Вызовы домофона — охране',
    },
    columnName: 'Название',
    columnWhat: 'Что',
    columnWho: 'Кому',
    columnWhen: 'Когда',
    columnEnabled: 'Включено',
    always: 'всегда',
    more: (count: number) => `+${count}`,
    edit: 'Изменить',
    delete: 'Удалить',
    enabledLabel: (name: string) => `Правило «${name}» включено`,
    empty: 'Правил пока нет',
    emptyHint:
      'Правило решает, о чём и кому сообщать. Например: «Сообщать директору, когда приходят руководители», ' +
      '«Тревоги дверей — в группу охраны»',
    botNotReady: 'Ни бот, ни почта не настроены или выключены — сообщения по правилам не уйдут.',
    botNotReadyLink: 'Настроить бота',
    noActiveRecipients: 'Нет ни одного подключённого получателя — сообщения по правилам некому отправить.',
    noActiveRecipientsLink: 'К получателям',
    /** Статус получателя в подсказке у серого имени. */
    recipientStatus: (status: string, channel: 'telegram' | 'email' = 'telegram'): string =>
      channel === 'email' && status === 'blocked'
        ? 'адреса нет на сервере'
        : ((
        {
          unlinked: 'не подключён',
          pendingLink: 'ждёт входа по ссылке',
          pendingConfirm: 'ждёт подтверждения',
          pendingCode: 'ждёт кода из письма',
          active: 'активен',
          blocked: 'заблокировал бота',
          left: 'рассылка остановлена',
        } as Record<string, string>
      )[status] ?? status),
    created: 'Правило создано',
    updated: 'Правило сохранено',
    deleted: 'Правило удалено',
    toggled: (enabled: boolean) => (enabled ? 'Правило включено' : 'Правило выключено'),
    confirmDeleteTitle: 'Удалить правило?',
    confirmDeleteMessage: (name: string) => `Правило «${name}» будет удалено — сообщения по нему перестанут приходить.`,
    /** Шторка редактора. */
    drawerNew: 'Новое правило',
    drawerSubtitle: 'Что случилось, о ком и где, когда и кому сообщить',
    sectionName: 'Название',
    namePlaceholder: 'Например, «Приходы руководителей»',
    sectionWhat: 'Что случилось',
    kind: 'Вид событий',
    triggers: 'События',
    needPermission: (permission: string) => `Нужно право «${permission}»`,
    incompatible: 'Не сочетается с выбранными: у этого события другие фильтры',
    personFiltersReset: 'Фильтры сотрудников сброшены',
    sectionScope: 'О ком и где',
    personas: 'Сотрудники',
    departments: 'Подразделения',
    departmentsHint: 'Включая вложенные',
    devices: 'Двери',
    territories: 'Зоны',
    territoriesHint: 'Откуда или куда прошёл',
    territoriesCallHint: 'Где стоит терминал, с которого вызов',
    numbers: 'Номера домофона',
    numbersHint: 'Только для вызовов: на какой номер звонят',
    numberOption: (number: string, name: string): string => `${number} — ${name}`,
    anyPlaceholder: 'Любые',
    sectionWhen: 'Когда',
    whenAlways: 'Всегда',
    whenSchedule: 'Только по расписанию',
    schedule: 'Расписание',
    scheduleHint: 'Например, ночью и в выходные — расписание из справочника «Расписания»',
    schedulePlaceholder: 'Выберите расписание',
    scheduleRequired: 'Выберите расписание',
    sectionOffline: 'Терминал не на связи',
    offlineMinutes: 'Сообщать, если нет связи дольше, мин',
    sectionPhoto: 'Кадр с камеры',
    attachPhoto: 'Прикладывать кадр с камеры',
    photoWarning: 'Кадр уйдёт на серверы Telegram и будет храниться там. Включайте, только если это допустимо на объекте.',
    sectionRecipients: 'Кому',
    recipients: 'Получатели',
    recipientsPlaceholder: 'Выберите получателей',
    groupHint: 'Сообщения в группу увидят все участники группы',
    /** Блок «Письма» (шаг 171): только если среди получателей есть почта. */
    emailMode: {
      title: 'Письма',
      immediate: 'Сразу',
      digest: 'Сводкой',
      every: 'Как часто',
      everyMinutes: (minutes: number): string => `раз в ${minutes} минут`,
      digestHint: 'Сводка — одно письмо со всеми событиями за период; удобно для проходов',
      alwaysImmediateHint: 'Пожарная тревога и вызовы домофона приходят сразу всегда',
      /** Домофония выключена (ADR-0052) — без упоминания вызовов. */
      alwaysImmediateHintNoIntercom: 'Пожарная тревога приходит сразу всегда',
      immediateHint: 'Письмо на каждое событие',
    },
    previewChannel: 'Канал предпросмотра',
    previewTelegram: 'Telegram',
    previewEmail: 'Письмо',
    previewSubject: 'Тема',
    sectionPreview: 'Как будет выглядеть',
    previewFor: (trigger: string) => `Пример для события «${trigger}»`,
    previewEmpty: 'Выберите событие — здесь появится пример сообщения',
    sendTest: 'Отправить тест',
    testSent: 'Тестовое сообщение поставлено в очередь всем получателям правила',
    testNeedsSave: 'Сначала сохраните изменения',
    /**
     * Итог раздела «О ком и где» фразой: «Все сотрудники подразделения «Склад»
     * на любых дверях». Пустой фильтр — «любые». ФИО — в именительном падеже.
     */
    scopeSummary: (p: {
      withPeople: boolean;
      personas: readonly string[];
      departments: readonly string[];
      devices: readonly string[];
      territories: readonly string[];
      /** Зона — где стоит терминал (вызовы, шаг 180), а не откуда или куда прошёл. */
      territoryOfDevice?: boolean;
    }): string => {
      const list = (names: readonly string[], quote: boolean) => {
        const shown = names.slice(0, 3).map((name) => (quote ? `«${name}»` : name));
        return names.length > 3 ? `${shown.join(', ')} и ещё ${names.length - 3}` : shown.join(', ');
      };
      const where = [
        p.devices.length === 0
          ? 'на любых дверях'
          : `${p.devices.length === 1 ? 'на двери' : 'на дверях'} ${list(p.devices, true)}`,
        p.territories.length === 0
          ? null
          : `${p.territories.length === 1 ? 'в зоне' : 'в зонах'} ${list(p.territories, true)}${p.territoryOfDevice ? '' : ' (откуда или куда)'}`,
      ]
        .filter(Boolean)
        .join(' ');
      if (!p.withPeople) return where.charAt(0).toUpperCase() + where.slice(1);
      // Оба фильтра сразу — пересечение: сотрудник из списка и из подразделения.
      const departments =
        p.departments.length === 0
          ? null
          : `${p.departments.length === 1 ? 'подразделения' : 'подразделений'} ${list(p.departments, true)}`;
      const people =
        p.personas.length > 0
          ? `${p.personas.length === 1 ? 'Сотрудник' : 'Сотрудники'} ${list(p.personas, false)}${
              departments ? ` из ${departments}` : ''
            }`
          : `Все сотрудники${departments ? ` ${departments}` : ''}`;
      return `${people} ${where}`;
    },
  },
  /** Вкладка «Бот». */
  bot: {
    cardTitle: 'Telegram-бот',
    statusOk: (username: string | null) => (username ? `на связи · @${username}` : 'на связи'),
    statusError: (reason: string) => `нет связи · ${reason}`,
    statusKeyMismatch: 'нужно ввести токен заново',
    statusOff: 'выключен',
    /** Код последней ошибки Bot API словами (`TelegramBotErrorCode`). */
    errorReason: (code: number | 'network' | 'timeout' | null): string => {
      if (code === 'network') return 'нет сети или прокси недоступен';
      if (code === 'timeout') return 'Telegram не ответил вовремя';
      if (code === 401) return 'токен отозван';
      if (code === 404) return 'токен не найден';
      if (code === 409) return 'бота опрашивает другой сервер';
      if (code === 429) return 'слишком частые запросы';
      if (code === null) return 'причина неизвестна';
      return `ошибка ${code}`;
    },
    token: 'Токен бота',
    tokenReplace: 'Заменить токен',
    tokenSet: 'Токен задан',
    tokenHint: 'Получите у @BotFather. Токен хранится зашифрованным и больше не показывается',
    tokenReplaceHint: 'Оставьте пустым, чтобы не менять',
    useProxy: 'Через прокси',
    proxyUrl: 'Адрес прокси',
    proxyPlaceholder: 'http://логин:пароль@host:port',
    proxyHint: 'Если Telegram недоступен из сети объекта',
    proxySetHint: 'Адрес задан и не показывается. Оставьте пустым, чтобы не менять',
    enabled: 'Включён',
    check: 'Проверить связь',
    saved: 'Настройки бота сохранены',
    checkOk: 'Связь с Telegram есть',
    checkFailed: (reason: string) => `Нет связи с Telegram: ${reason}`,
    lastOkAt: (when: string) => `Последний удачный обмен: ${when}`,
    howToTitle: 'Как создать бота',
    howToSteps: [
      'Откройте в Telegram @BotFather и нажмите «Запустить».',
      'Отправьте команду /newbot, придумайте боту имя и адрес, оканчивающийся на bot.',
      'Скопируйте токен из ответа BotFather и вставьте его в поле «Токен бота».',
    ],
  },
  /** Вкладка «Почта» и окно кода получателя-почты (шаг 171). */
  mail: {
    cardTitle: 'Почтовый сервер',
    statusOk: (from: string | null) => (from ? `работает · ${from}` : 'работает'),
    statusUnreachable: 'нет связи',
    statusAuthFailed: 'отказ входа',
    statusKeyMismatch: 'нужно ввести пароль заново',
    statusOff: 'выключено',
    /** Пояснение к красному статусу по коду последней ошибки (`MailErrorCode`). */
    errorReason: (code: number | 'network' | 'timeout' | 'certificate' | null): string => {
      if (code === 'network') return 'сервер не найден или не отвечает';
      if (code === 'timeout') return 'сервер не ответил вовремя';
      if (code === 'certificate') return 'сертификат сервера не принят';
      if (code === 530 || code === 534 || code === 535) return 'логин или пароль не приняты';
      if (code === null) return 'причина неизвестна';
      return `ошибка ${code}`;
    },
    provider: 'Почтовая служба',
    providers: { yandex: 'Яндекс', mailru: 'Mail.ru', gmail: 'Gmail', custom: 'Свой сервер' },
    /** Предустановки служб: поля остаются редактируемыми. */
    presets: {
      yandex: { host: 'smtp.yandex.ru', port: 465, security: 'tls' },
      mailru: { host: 'smtp.mail.ru', port: 465, security: 'tls' },
      gmail: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
    },
    host: 'Сервер',
    hostPlaceholder: 'smtp.company.ru',
    port: 'Порт',
    security: 'Защита',
    securityTls: 'TLS',
    securityStarttls: 'STARTTLS',
    securityNone: 'Без шифрования',
    securityNoneHint: 'Только для почтового сервера в сети объекта',
    username: 'Логин',
    usernamePlaceholder: 'robot@company.ru',
    usernameHint: 'Обычно — адрес ящика. Пусто — вход без пароля (почтовый сервер в сети организации)',
    password: 'Пароль',
    passwordSet: 'Пароль задан',
    passwordReplace: 'Заменить пароль',
    passwordReplaceHint: 'Оставьте пустым, чтобы не менять',
    passwordHint: 'Хранится зашифрованным и больше не показывается',
    appPasswordTitle: 'Нужен пароль приложения, а не пароль от почты',
    appPasswordHowTo: {
      yandex:
        'Яндекс ID → «Безопасность» → «Пароли приложений» → «Почта»: создайте пароль и вставьте его сюда. ' +
        'В настройках почты («Почтовые программы») должен быть разрешён доступ по IMAP с паролями приложений.',
      mailru:
        'Mail ID → «Безопасность» → «Пароли для внешних приложений»: создайте пароль с доступом «Почта» и ' +
        'вставьте его сюда.',
      gmail:
        'Аккаунт Google → «Безопасность»: включите двухэтапную аутентификацию, затем «Пароли приложений» — ' +
        'создайте пароль из 16 букв и вставьте его сюда.',
    },
    fromAddress: 'Адрес отправителя',
    fromAddressHint: 'У Яндекса, Mail.ru и Gmail — тот же адрес, что и логин',
    fromName: 'Имя отправителя',
    fromNamePlaceholder: 'СКУД «Рефлекс» — Склад №3',
    maxPerHour: 'Не больше писем в час',
    maxPerHourHint: 'У бесплатных ящиков есть дневные лимиты',
    allowSelfSigned: 'Доверять самоподписанному сертификату',
    selfSignedWarning:
      'Сервер не будет проверяться: письма и пароль может перехватить тот, кто встанет между сервером СКУД и ' +
      'почтовым сервером. Включайте, только если почтовый сервер — в сети объекта и сертификат у него свой.',
    enabled: 'Включено',
    check: 'Проверить вход',
    checkOk: 'Вход на почтовый сервер выполнен',
    checkFailed: (reason: string) => `Почтовый сервер: ${reason}`,
    sendTest: 'Отправить проверочное письмо…',
    saved: 'Настройки почты сохранены',
    lastOkAt: (when: string) => `Последний удачный обмен: ${when}`,
    /** Окно проверочного письма. */
    testTitle: 'Проверочное письмо',
    testTo: 'Кому',
    testHint: 'Письмо уйдёт сразу, мимо получателей. Не больше 5 писем в час',
    testSend: 'Отправить',
    testSent: (to: string) => `Письмо отправлено на ${to} — проверьте ящик и папку «Спам»`,
    /** «ivan@company.ru» → «i***@company.ru»: адрес в окне кода, чтобы не читать его вслух целиком. */
    maskEmail: (address: string): string => {
      const at = address.lastIndexOf('@');
      if (at <= 0) return address;
      return `${address.charAt(0)}***${address.slice(at)}`;
    },
    /** Окно получателя-почты. */
    name: 'Имя',
    namePlaceholder: 'Например, «Директор» или «Бухгалтерия»',
    email: 'Адрес почты',
    emailPlaceholder: 'ivan@company.ru',
    sendCode: 'Отправить код',
    changeEmailTitle: (name: string) => `Сменить адрес: ${name}`,
    newEmail: 'Новый адрес',
    changeEmailHint: 'На новый адрес уйдёт письмо с кодом; до ввода кода рассылка на почту приостановится',
    codeTitle: (name: string) => `Код подтверждения: ${name}`,
    codeSentTo: (masked: string) => `Код отправлен на ${masked}`,
    code: 'Код из письма',
    codeHint: 'Попросите получателя назвать код из письма. Письмо может попасть в «Спам»',
    attemptsLeft: (count: number): string => `Осталось попыток: ${count}`,
    verify: 'Подтвердить',
    resend: 'Отправить ещё раз',
    resendIn: (seconds: number): string => `Отправить ещё раз через ${seconds} с`,
    codeResent: 'Новый код отправлен',
    verified: 'Адрес подтверждён — письма будут приходить на него',
  },
  /** Вкладка «Получатели». */
  recipients: {
    add: 'Добавить получателя',
    botRequired: 'Сначала подключите бота',
    mailRequired: 'Сначала настройте почту',
    channelRequired: 'Сначала подключите бота или настройте почту',
    empty: 'Получателей пока нет',
    emptyHint: 'Добавьте получателя: в Telegram он подключится по QR-коду, на почту — по коду из письма',
    columnName: 'Имя',
    columnChannel: 'Канал',
    channelTelegram: 'Telegram',
    channelEmail: 'Почта',
    columnKind: 'Вид',
    columnTarget: 'Куда',
    changeEmail: 'Сменить адрес',
    sendCode: 'Отправить код',
    sendTestEmail: 'Отправить проверочное письмо',
    columnStatus: 'Статус',
    columnOperator: 'Оператор',
    columnUsage: 'Используется',
    kindPrivate: 'личный',
    kindGroup: 'группа',
    statusUnlinked: 'не подключён',
    statusPendingLink: (seconds: number) =>
      seconds > 0 ? `ждёт входа по ссылке · ещё ${Math.ceil(seconds / 60)} мин` : 'ссылка устарела',
    statusPendingConfirm: 'ждёт подтверждения',
    statusPendingCode: 'ждёт код',
    statusEmailGone: 'адреса нет на сервере',
    statusActive: 'активен',
    statusBlocked: 'заблокировал бота',
    statusLeft: 'бот исключён из группы',
    statusLeftPrivate: 'рассылка остановлена',
    confirm: 'Подтвердить',
    reject: 'Отклонить',
    edit: 'Изменить',
    newLink: 'Новая ссылка',
    sendTest: 'Отправить проверочное сообщение',
    testQueued: 'Отправлено в очередь — проверьте журнал отправки',
    delete: 'Удалить',
    confirmed: 'Получатель подключён',
    rejected: 'Подключение отклонено',
    updated: 'Получатель изменён',
    deleted: 'Получатель удалён',
    editTitle: 'Изменить получателя',
    confirmDeleteTitle: 'Удалить получателя?',
    confirmDeleteMessage: (name: string, rules: number, deliveries: number): string =>
      rules + deliveries === 0
        ? `Получатель «${name}» будет удалён.`
        : `Получатель «${name}» будет удалён и убран из ${recipientUsageList(rules, deliveries, 'genitive')}.`,
  },
  /** «3 правила, 1 рассылка» — где получатель используется; нигде — прочерк. */
  recipientUsage: (rules: number, deliveries: number): string =>
    rules + deliveries === 0 ? '—' : recipientUsageList(rules, deliveries, 'nominative'),
  /** Окно «Добавить получателя» / «Новая ссылка». */
  linkModal: {
    createTitle: 'Добавить получателя',
    /** Шаг 1 окна (шаг 171): канал. */
    channel: 'Канал',
    channelTelegramTitle: 'Telegram',
    channelTelegramDescription: 'Личный чат или группа',
    channelEmailTitle: 'Почта',
    channelEmailDescription: 'На адрес',
    newLinkTitle: (name: string) => `Новая ссылка: ${name}`,
    name: 'Имя',
    namePlaceholder: 'Например, «Директор» или «Охрана — группа»',
    kind: 'Куда отправлять',
    kindPrivateTitle: 'Личный чат',
    kindPrivateDescription: 'Сообщения одному человеку',
    kindGroupTitle: 'Группа',
    kindGroupDescription: 'Видят все участники группы',
    user: 'Это оператор системы',
    userPlaceholder: 'Не выбран',
    userHint: 'Необязательно: отметка для удобства, права оператора это не меняет',
    groupWarning: 'Всё, что придёт в группу, увидят все её участники',
    createLink: 'Создать ссылку',
    newLinkWarning: 'Прежний чат будет отвязан: рассылка в него прекратится, пока по новой ссылке не подключатся снова',
    issueLink: 'Выдать ссылку',
    linkLabel: 'Ссылка подключения',
    copy: 'Скопировать',
    copied: 'Скопировано',
    expiresIn: 'Ссылка действует ещё',
    instructionPrivate: 'Откройте ссылку на телефоне и нажмите «Запустить»',
    instructionGroup: 'Откройте ссылку, выберите группу и добавьте бота',
    waiting: 'Ждём, когда по ссылке подключатся…',
    connected: (chat: string) => `Подключился: ${chat}`,
    expired: 'Ссылка устарела',
    createNew: 'Создать новую',
    active: 'Получатель подключён — сообщения будут приходить в этот чат',
    done: 'Готово',
    close: 'Закрыть',
  },
  /** Обратный отсчёт срока ссылки: «14:32». */
  linkExpiresIn: (seconds: number): string => {
    const total = Math.max(0, Math.floor(seconds));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  },
  /** Чат из Telegram для экрана: «Иван Петров (@ivpetrov)». */
  telegramChat: (title: string | null, username: string | null): string =>
    [title, username ? `(@${username})` : null].filter(Boolean).join(' ') || '—',
  /** {changes} аудита `telegram.botSaved` (шаг 159): только признаки, без токена и адреса прокси. */
  botSavedSummary: (p: { enabled: boolean; tokenChanged: boolean; proxyConfigured: boolean }): string =>
    [
      p.enabled ? 'бот включён' : 'бот выключен',
      p.tokenChanged ? 'токен заменён' : 'токен прежний',
      p.proxyConfigured ? 'через прокси' : 'без прокси',
    ].join(', '),
  /** {changes} аудита `mail.settingsSaved` (шаг 169): без пароля — только сменён ли он. */
  mailSavedSummary: (p: {
    enabled: boolean;
    host: string;
    port: number;
    fromAddress: string;
    passwordChanged: boolean;
  }): string =>
    [
      p.enabled ? 'почта включена' : 'почта выключена',
      `сервер ${p.host}:${p.port}`,
      `отправитель ${p.fromAddress}`,
      p.passwordChanged ? 'пароль заменён' : 'пароль прежний',
    ].join(', '),
  /** {state} аудита `notificationRule.toggled` (шаг 163). */
  ruleEnabledState: (enabled: boolean): string => (enabled ? 'включено' : 'выключено'),
  /** {chat} аудита получателя (шаг 160): имя из Telegram и @username, если есть. */
  telegramChatLabel: (title: string | null, username: string | null): string =>
    [title ? `«${title}»` : null, username ? `(@${username})` : null].filter(Boolean).join(' ') || 'без имени',
  /** {reason} аудита `notificationRecipient.lost`. */
  recipientLostReasons: {
    blocked: 'пользователь заблокировал бота',
    left: 'бота исключили из группы',
    stopped: 'в чате отправлена команда /stop',
    /** Почта (шаг 170): сервер ответил «такого адреса нет» (550/551/553). */
    emailGone: 'почтовый сервер ответил, что такого адреса нет',
  },
  /** {chat} аудита `notificationRecipient.confirmed`: чат Telegram или адрес почты (шаг 170). */
  confirmedTarget: {
    telegram: (chat: string): string => `чата Telegram ${chat}`,
    email: (email: string): string => `адреса ${email}`,
  },
} as const;

/** Формы слова для `pluralForm`: [1, 2–4, 5+]. */
const RULE_FORMS = { nominative: ['правило', 'правила', 'правил'], genitive: ['правила', 'правил', 'правил'] } as const;
const DELIVERY_FORMS = { nominative: ['рассылка', 'рассылки', 'рассылок'], genitive: ['рассылки', 'рассылок', 'рассылок'] } as const;

function pluralFormOf(count: number, [one, few, many]: readonly [string, string, string]): string {
  return pluralForm(count, one, few, many);
}

/** «3 правила, 1 рассылка» (именительный) или «из 3 правил и 1 рассылки» (родительный); нули опускаются. */
function recipientUsageList(rules: number, deliveries: number, grammaticalCase: 'nominative' | 'genitive'): string {
  const parts = [
    rules > 0 ? `${rules} ${pluralFormOf(rules, RULE_FORMS[grammaticalCase])}` : null,
    deliveries > 0 ? `${deliveries} ${pluralFormOf(deliveries, DELIVERY_FORMS[grammaticalCase])}` : null,
  ].filter((part): part is string => part !== null);
  return parts.join(grammaticalCase === 'nominative' ? ', ' : ' и ');
}

/** «1 сообщение», «3 сообщения», «37 сообщений» (шаг 191). */
function pluralizeMessages(count: number): string {
  return pluralForm(count, 'сообщение', 'сообщения', 'сообщений');
}
