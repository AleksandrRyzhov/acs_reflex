/** Тексты интерфейса — секции `intercom`. Правила словаря — `ui/index.ts`. */

import type { IntercomCallMissReason } from '../../intercom/calls';
import type { IntercomTalkEndReason } from '../../intercom/talk';
import type { MediaEndReason } from '../../intercom/media-frame';
import { OUTSIDE, pluralForm } from './internal';

// --- Домофония (этап 6) ---
export const intercomMessages = {
  /** {state} ошибки `intercom.deviceUnavailable` у непринятого устройства (шаг 175); остальные — `devices.states`. */
  stateNotAdopted: 'Не принято',
  /** Диагностика устройства (шаг 213): регистрация терминала на SIP-станции. */
  sipRegisteredUntil: (time: string) => `SIP: зарегистрирован до ${time}`,
  sipNotRegistered: 'нет регистрации',
  sipNotListening: 'SIP: станция не слушает',
  /** Диагностика устройства (шаг 214): справочник номеров на терминале. */
  phonebookMatches: (count: number) => `Номеров на терминале: ${count} (совпадает)`,
  phonebookUnchecked: 'Номеров на терминале: не проверялись',
  phonebookDiffers: 'Номеров на терминале: не совпадает',
  /** {reason} записи `intercom.talkEnded` (шаг 176). */
  talkEndReasons: {
    operator: 'завершил оператор',
    silence: 'нет звука от оператора',
    timeLimit: 'истёк предел времени разговора',
    mediaClosed: 'оператор закрыл видео',
    loggedOut: 'сессия оператора закрыта',
    permissions: 'изменились права оператора',
    deviceOffline: 'устройство недоступно',
    deviceDropped: 'устройство прервало звук',
    shutdown: 'остановка сервера',
    mediaLost: 'связь с терминалом потеряна',
  } satisfies Record<IntercomTalkEndReason, string>,
  /** {recipients} записи `intercom.callMissed`, когда активных адресатов не осталось. */
  callNoRecipients: '—',
  /** {reason} записи `intercom.callMissed` (шаг 215). */
  callMissReasons: {
    noAnswer: 'никто не ответил',
    unavailable: 'никого нет в сети',
    allDeclined: 'все отклонили',
    cancelled: 'посетитель положил трубку',
  } satisfies Record<IntercomCallMissReason, string>,
  /** Пропущенные вызовы на главной (шаг 217). */
  missed: {
    title: 'Пропущенные вызовы',
    /** Причина для адресата: `unavailable` — про него самого. */
    reasons: {
      noAnswer: 'никто не ответил',
      unavailable: 'вы были не в сети',
      allDeclined: 'все отклонили',
      cancelled: 'посетитель положил трубку',
    } satisfies Record<IntercomCallMissReason, string>,
    ringSeconds: (seconds: number): string => `звонил ${Math.max(0, Math.round(seconds))} с`,
    /** «Вход в цех» → 5 Начальник производства. Номера нет — у «Центра» не был назначен. */
    route: (device: string, number: string, name: string): string =>
      number === '' ? `«${device}» → номер не назначен` : `«${device}» → ${number} ${name}`,
    snapshot: 'Снимок звонящего',
    noSnapshot: 'Без снимка',
    video: 'Видео',
  },
  /** {who} записи `intercom.callEnded`, когда трубку положил ответивший. Имя — именительный падеж. */
  callHungUpByOperator: (name: string): string => `трубку положил ${name}`,
  /** {who} записи `intercom.callEnded`, когда трубку положил посетитель. */
  callHungUpByVisitor: 'трубку положил посетитель',
  /** {who} записи `intercom.callEnded`, когда терминал не прислал ACK на ответ. */
  callHungUpByTimeout: 'терминал не подтвердил разговор',
  /** {duration} записи `intercom.talkEnded`: «45 с», «1 мин 05 с». */
  talkDuration: (seconds: number): string => {
    const whole = Math.max(0, Math.round(seconds));
    const minutes = Math.floor(whole / 60);
    const rest = whole % 60;
    return minutes === 0 ? `${rest} с` : `${minutes} мин ${String(rest).padStart(2, '0')} с`;
  },
  /** {changes} записи `intercom.numberUpdated` (шаг 211). */
  numberChangeSummary: (p: { renamed: boolean; recipients: boolean; door: boolean; scope: boolean }): string => {
    const parts = [
      p.renamed ? 'номер или название' : null,
      p.recipients ? 'адресаты' : null,
      p.door ? 'открытие двери' : null,
      p.scope ? 'откуда можно набрать' : null,
    ].filter((part): part is string => part !== null);
    return parts.join(', ');
  },
  /** {where} записи `intercom.centerChanged`: общая настройка или имя терминала. */
  centerWhere: (deviceName: string | null): string =>
    deviceName === null ? 'для всех терминалов' : `устройства «${deviceName}»`,
  /** {call} записи `intercom.centerChanged`. `inherit` — строка терминала удалена. */
  centerCall: (p: { inherit: boolean; number: { number: string; name: string } | null }): string => {
    if (p.inherit) return 'как у всех';
    if (p.number === null) return 'не назначена';
    return `номер ${p.number.number} «${p.number.name}»`;
  },

  // Справочник номеров (шаг 212).
  numbers: {
    title: 'Номера домофона',
    create: 'Добавить номер',
    createTitle: 'Новый номер',
    editTitle: 'Номер',
    empty: 'Номеров пока нет',
    emptyHint: 'Посетитель набирает номер на клавиатуре терминала — звонок приходит выбранным людям',
    emptySearch: 'Ничего не найдено',
    search: 'Поиск',
    searchPlaceholder: 'Номер, название или адресат',
    columnNumber: 'Номер',
    columnName: 'Название',
    columnRecipients: 'Кому звонит',
    columnDoor: 'Дверь',
    columnOrigin: 'Откуда',
    canOpenDoor: 'Можно открыть дверь',
    nobodyAnswers: 'Никто не ответит: все адресаты отключены',
    recipientDisabled: 'Учётная запись отключена',
    recipientsMore: (count: number): string =>
      `и ещё ${count} ${pluralForm(count, 'адресат', 'адресата', 'адресатов')}`,
    numberHint: 'Набирается на клавиатуре терминала',
    recipientsLabel: 'Кому звонит',
    recipientsHint: 'Звонит у всех сразу, разговаривает первый ответивший',
    recipientsPlaceholder: 'Учётные записи',
    recipientOption: (name: string, active: boolean): string => (active ? name : `${name} (отключена)`),
    doorLabel: 'Адресат может открыть дверь звонящего терминала',
    doorHint: 'Только во время разговора, даже без права управлять дверями',
    scopeLabel: 'Можно набрать с',
    scopeAll: 'Всех терминалов',
    scopeSelected: 'Выбранных',
    zonesLabel: 'Зоны',
    zonesPlaceholder: 'Зоны',
    terminalsLabel: 'Терминалы',
    terminalsPlaceholder: 'Терминалы',
    terminalsCount: (count: number): string => `${count} ${pluralForm(count, 'терминал', 'терминала', 'терминалов')}`,
    zonesCount: (count: number): string => `${count} ${pluralForm(count, 'зона', 'зоны', 'зон')}`,
    willReceive: (count: number): string => {
      const verb = count % 10 === 1 && count % 100 !== 11 ? 'получит' : 'получат';
      return `Номер ${verb} ${count} ${pluralForm(count, 'терминал', 'терминала', 'терминалов')}`;
    },
    originAll: 'Все терминалы',
    originCounts: (terminals: number, zones: number): string => {
      const parts: string[] = [];
      if (terminals > 0) parts.push(`${terminals} ${pluralForm(terminals, 'терминал', 'терминала', 'терминалов')}`);
      if (zones > 0) parts.push(`${zones} ${pluralForm(zones, 'зона', 'зоны', 'зон')}`);
      return parts.join(', ');
    },
    openTaken: 'открыть',
    missing: 'Этого номера уже нет',
    created: 'Номер добавлен',
    updated: 'Номер изменён',
    deleted: 'Номер удалён',
    confirmDeleteTitle: 'Удалить номер',
    confirmDelete: (title: string): string => `Удалить номер «${title}»?`,
    confirmDeleteCenter: (p: { title: string; global: boolean; terminals: number }): string => {
      const places: string[] = [];
      if (p.global) places.push('в общей настройке');
      if (p.terminals > 0) {
        places.push(`у ${p.terminals} ${pluralForm(p.terminals, 'терминала', 'терминалов', 'терминалов')}`);
      }
      return (
        `Номер «${p.title}» — кнопка «Центр» ${places.join(' и ')}. ` +
        'После удаления там она никуда не позвонит: терминал прозвонит минуту и скажет «нет ответа».'
      );
    },
    numberTitle: (number: string, name: string): string => `${number} — ${name}`,
    centerLabel: 'Кнопка «Центр» на терминалах звонит на',
    centerNowhere: 'Никуда — терминал прозвонит минуту и скажет «нет ответа»',
    centerSaved: 'Кнопка «Центр» сохранена',
    deviceCenterLabel: 'Кнопка «Центр» этого терминала',
    deviceCenterInherit: (title: string | null): string =>
      title === null ? 'Как у всех (никуда)' : `Как у всех (${title})`,
    deviceSectionTitle: 'Домофон',
    userBlockTitle: 'Номера домофона',
  },

  // Окно разговора (шаг 177).
  sectionTitle: 'Видео и разговор',
  sectionText: 'Видео с терминала, звук и разговор с человеком у двери.',
  sectionNeedsOnline: 'Доступно, когда устройство на связи.',
  open: 'Открыть',
  openVideo: 'Видео и разговор',
  /** Размещение двери в шапке окна: «Цех ↔ Снаружи». */
  placement: (zone: string, outer: string | null): string => `${zone} ↔ ${outer ?? OUTSIDE}`,
  fullscreen: 'На весь экран',
  exitFullscreen: 'Выйти из полноэкранного режима',
  talk: 'Говорить',
  onAir: 'В эфире',
  pushToTalkHint: 'Удерживайте пробел, чтобы говорить, пока окно в фокусе.',
  talkBusy: (userName: string): string => `Сейчас говорит ${userName}`,
  talkEnded: 'Разговор завершён',
  soundOn: 'Включить звук терминала',
  soundOff: 'Выключить звук терминала',
  enableSound: 'Включить звук',
  openDoor: 'Открыть дверь',
  close: 'Закрыть',
  retry: 'Подключиться снова',
  connecting: 'Подключаемся к терминалу…',
  reconnecting: 'Восстанавливаем связь…',
  level: 'Уровень микрофона',
  videoUnsupported: 'Браузер не умеет показывать видео — обновите Chrome, Edge, Firefox или Safari. Звук и разговор работают.',
  /** Почему сервер закрыл поток видео (кадр `end`). */
  mediaEndReasons: {
    authFailed: 'Видео остановлено: неверный пароль устройства.',
    unavailable: 'Видео остановлено: терминал недоступен.',
    slow: 'Видео остановлено: сеть не успевала передавать кадры.',
    deviceChanged: 'Видео остановлено: устройство выключено или изменены его настройки подключения.',
    forbidden: 'Видео остановлено: изменились права доступа.',
    shutdown: 'Видео остановлено: сервер перезапускается.',
  } satisfies Record<MediaEndReason, string>,
  micInsecure: 'Микрофон доступен только по HTTPS.',
  /** Страница открыта по http:// с адреса в сети (шаг 229): браузер не даёт ни звук, ни микрофон. */
  mediaInsecure: 'Звук и микрофон недоступны: страница открыта без защищённого соединения.',
  mediaInsecureHow: 'Откройте систему по адресу, начинающемуся с https://. Видео работает и так.',
  micDenied: 'Разрешите микрофон для этого сайта в настройках браузера.',
  micDeniedHow: 'Нажмите значок замка слева в адресной строке → «Микрофон» → «Разрешить» и снова нажмите «Говорить».',
  micNotFound: 'Микрофон не найден. Подключите микрофон или гарнитуру.',
  micFailed: 'Не удалось включить микрофон: он занят другой программой или недоступен.',

  // Звонок у адресатов поверх любого экрана (шаг 179).
  calls: {
    /** Заголовок карточки: «Вызов на 5 · Начальник производства». */
    cardTitle: (number: string, name: string): string => `Вызов на ${number} · ${name}`,
    fromDevice: (deviceName: string): string => `с терминала «${deviceName}»`,
    /** «звонит 0:12». */
    ringingFor: (seconds: number): string => {
      const whole = Math.max(0, Math.floor(seconds));
      return `звонит ${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
    },
    answer: 'Ответить',
    decline: 'Отклонить',
    declineOnlyMine: 'Отклонить только у меня — у остальных адресатов продолжит звонить',
    keyboardHint: 'Enter — ответить, Esc — отклонить',
    connecting: 'Соединяем…',
    /** Род учётной записи неизвестен — «Ответил(а)». Имя — именительный падеж. */
    answeredBy: (name: string): string => `Ответил(а) ${name}`,
    missed: 'Пропущенный вызов',
    ended: 'Вызов завершён',
    /** Для экранного диктора (`aria-live`) и уведомления браузера. */
    announce: (number: string, deviceName: string): string => `Вызов на номер ${number} с терминала «${deviceName}»`,
    notificationTitle: (number: string, deviceName: string): string => `Вызов на номер ${number} с «${deviceName}»`,
    soundBlocked: 'Нажмите, чтобы включить звук вызова',
    /** Подзаголовок окна разговора: номер, на который звонили. */
    callNumber: (number: string, name: string): string => `Номер ${number} · ${name}`,
    hangUp: 'Завершить',
    noMicrophone: 'Микрофон не включился — посетитель вас не слышит. Видео, звук терминала и дверь работают.',
    // Выключатель звука вызова рядом с колокольчиком тревог и пункт меню пользователя — только у адресатов
    // хотя бы одного номера.
    ringSound: 'Звук вызова домофона',
    ringSoundOn: 'Звук вызова домофона включён — нажмите, чтобы выключить',
    ringSoundOff: 'Звук вызова домофона выключен — нажмите, чтобы включить',
    notificationsEnable: 'Уведомлять о вызовах, когда вкладка свёрнута',
    notificationsOn: 'Уведомления о вызовах включены',
    notificationsDenied: 'Уведомления о вызовах запрещены в настройках браузера',
  },
} as const;
