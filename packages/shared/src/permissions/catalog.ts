/**
 * Реестр прав — единственный источник правды.
 *
 * Используется guard-ом на сервере, гейтами в интерфейсе и матричным
 * тестом, который падает, если у эндпоинта забыли указать право.
 *
 * Модель плоская, без ролей: при 1–7 операторах роли добавили бы слой
 * абстракции без выигрыша. Их можно ввести позже как шаблоны наборов
 * прав, не меняя схему.
 *
 * Правило выдачи: оператор не может выдать право, которого нет у него
 * самого. Иначе любой, кто умеет создавать пользователей, повысил бы
 * себе привилегии через подставное лицо.
 */

import type { FeatureName, Features } from '../schemas/auth';

export const PERMISSION_GROUPS = {
  personas: 'Сотрудники',
  positions: 'Должности',
  departments: 'Подразделения',
  schedules: 'Расписания',
  accessGroups: 'Группы доступа',
  territories: 'Территории',
  devices: 'Устройства',
  users: 'Пользователи системы',
  journal: 'Журнал событий',
  photoControl: 'Фотоконтроль',
  reports: 'Отчёты',
  workTime: 'Рабочее время',
  system: 'Система',
  notifications: 'Рассылки',
  intercom: 'Домофония',
} as const;

export type PermissionGroup = keyof typeof PERMISSION_GROUPS;

interface PermissionDefinition {
  readonly group: PermissionGroup;
  readonly title: string;
  /**
   * Права, которые это право включает автоматически.
   * Возможность изменять запись бессмысленна без возможности её видеть.
   */
  readonly implies?: readonly string[];
}

export const PERMISSION_CATALOG = {
  // --- Сотрудники ---
  'personas.view': { group: 'personas', title: 'Просмотр сотрудников' },
  'personas.create': { group: 'personas', title: 'Создание сотрудников', implies: ['personas.view'] },
  'personas.update': { group: 'personas', title: 'Изменение сотрудников', implies: ['personas.view'] },
  'personas.delete': { group: 'personas', title: 'Удаление сотрудников', implies: ['personas.view'] },
  'personas.bulk': {
    group: 'personas',
    title: 'Массовые операции',
    implies: ['personas.view', 'personas.update'],
  },
  'personas.history': {
    group: 'personas',
    title: 'Просмотр истории изменений',
    implies: ['personas.view'],
  },

  // --- Должности ---
  'positions.view': { group: 'positions', title: 'Просмотр должностей' },
  'positions.manage': {
    group: 'positions',
    title: 'Управление должностями',
    implies: ['positions.view'],
  },

  // --- Подразделения ---
  'departments.view': { group: 'departments', title: 'Просмотр подразделений' },
  'departments.manage': {
    group: 'departments',
    title: 'Управление подразделениями',
    implies: ['departments.view'],
  },

  // --- Расписания ---
  'schedules.view': { group: 'schedules', title: 'Просмотр расписаний' },
  'schedules.manage': {
    group: 'schedules',
    title: 'Управление расписаниями',
    implies: ['schedules.view'],
  },

  // --- Группы доступа ---
  'accessGroups.view': { group: 'accessGroups', title: 'Просмотр групп доступа' },
  'accessGroups.manage': {
    group: 'accessGroups',
    title: 'Управление группами доступа',
    implies: ['accessGroups.view'],
  },

  // --- Территории ---
  // Справочник зон (этап 3, ADR-0025). Размещение двери в зоне — настройка
  // устройства, её право — devices.manage (шаг 131).
  'territories.view': { group: 'territories', title: 'Просмотр зон' },
  'territories.manage': {
    group: 'territories',
    title: 'Управление зонами',
    implies: ['territories.view'],
  },

  // --- Устройства ---
  'devices.view': { group: 'devices', title: 'Просмотр устройств' },
  'devices.manage': { group: 'devices', title: 'Управление устройствами', implies: ['devices.view'] },
  // Отдельно от devices.manage: открыть дверь опаснее, чем переименовать устройство (stage2-devices.md).
  'devices.control': { group: 'devices', title: 'Управление дверями', implies: ['devices.view'] },

  // --- Пользователи системы ---
  'users.view': { group: 'users', title: 'Просмотр пользователей' },
  'users.create': { group: 'users', title: 'Создание пользователей', implies: ['users.view'] },
  'users.update': { group: 'users', title: 'Изменение пользователей', implies: ['users.view'] },
  'users.delete': { group: 'users', title: 'Удаление пользователей', implies: ['users.view'] },

  // --- Журнал событий ---
  // Весь журнал: проходы и события терминалов, кадры проходов и действия операторов
  // (ADR-0023, п. 8). Записи аудита дополнительно видны по праву своего типа
  // (requiredPermission в каталоге событий): попытки входа — только с users.view.
  'journal.view': { group: 'journal', title: 'Просмотр журнала событий' },

  // --- Фотоконтроль ---
  // Отдельно от journal.view: охраннику на посту нужны живые кадры проходов
  // своих дверей, а не весь журнал с действиями операторов. Фото сотрудников
  // из базы на этом экране видны без personas.view — сверка лица с фото и
  // есть назначение экрана.
  'photoControl.view': { group: 'photoControl', title: 'Просмотр фотоконтроля' },

  // --- Отчёты ---
  // Проходы, присутствие, нарушения, посещаемость, эвакуация (ADR-0029, п. 6).
  // Не требует personas.view: право на отчёт и есть право видеть эти сведения.
  'reports.view': { group: 'reports', title: 'Просмотр отчётов' },
  // Табель, опоздания и ранние уходы (шаг 154, ADR-0031, п. 8) — сведения о
  // рабочем времени, отдельно от отчётов о проходах. Экран отчёта и каталог —
  // под reports.view, отсюда implies.
  'reports.timesheet': { group: 'reports', title: 'Табель и опоздания', implies: ['reports.view'] },

  // --- Рабочее время ---
  // Графики, праздники, назначения, отсутствия (ADR-0031, п. 8). Табель — не здесь: reports.timesheet.
  'workTime.view': { group: 'workTime', title: 'Просмотр графиков работы' },
  'workTime.manage': {
    group: 'workTime',
    title: 'Управление графиками работы',
    implies: ['workTime.view'],
  },

  // --- Система ---
  // Раздел «Система» (аудит 2026-10): лицензия, версия, часы и пояс сервера,
  // резервные копии. Для администратора объекта, не для поста охраны.
  'system.view': { group: 'system', title: 'Просмотр состояния системы' },
  // ADR-0047, п. 5: менять сроки хранения файлов и переносить месяцы журнала в архив и
  // обратно — одно решение о данных объекта, отдельного права на сроки нет. Смотреть — system.view.
  'system.storage': { group: 'system', title: 'Хранение данных и архив событий', implies: ['system.view'] },

  // --- Рассылки ---
  // Этап 5 (ADR-0032): рассылка выносит данные наружу (Telegram, почта) —
  // отдельное право, а не часть system.view.
  'notifications.view': { group: 'notifications', title: 'Просмотр рассылок' },
  'notifications.manage': {
    group: 'notifications',
    title: 'Управление рассылками',
    implies: ['notifications.view'],
  },

  // --- Домофония ---
  // Этап 6 (ADR-0033, п. 8): самому открыть видео терминала и говорить. Дверь из
  // разговора — по-прежнему devices.control; ответить на вызов — адресат номера
  // без права (ADR-0042, п. 4).
  'intercom.use': { group: 'intercom', title: 'Видео и разговор с терминалом', implies: ['devices.view'] },
  // Справочник номеров (шаг 211, ADR-0042). Быть адресатом права не требует.
  // implies — чтобы выбрать адресатов и терминалы, не выдавая лишнего.
  'intercom.manage': {
    group: 'intercom',
    title: 'Справочник номеров домофона',
    implies: ['users.view', 'devices.view'],
  },
} as const satisfies Record<string, PermissionDefinition>;

export type Permission = keyof typeof PERMISSION_CATALOG;

export const ALL_PERMISSIONS = Object.keys(PERMISSION_CATALOG) as Permission[];

/**
 * Раскрывает права вместе со всем, что они включают.
 *
 * Транзитивно: если A включает B, а B включает C, то выдача A
 * даёт все три. Циклы в каталоге невозможны, но обход всё равно
 * защищён от повторного посещения.
 */
export function expandPermissions(permissions: readonly string[]): Set<Permission> {
  const expanded = new Set<Permission>();

  const visit = (permission: string): void => {
    if (!isPermission(permission) || expanded.has(permission)) return;

    expanded.add(permission);
    const definition = PERMISSION_CATALOG[permission] as PermissionDefinition;
    definition.implies?.forEach(visit);
  };

  permissions.forEach(visit);
  return expanded;
}

/**
 * Функция, к которой относится право (ADR-0052): выключена функция — право не
 * отдаётся в `CurrentUser.permissions`, и интерфейс прячет его так же, как
 * неимеющееся. `null` — право работает всегда. По группе каталога: новое право
 * группы `intercom` попадает под переключатель само.
 */
export function permissionFeature(permission: Permission): FeatureName | null {
  return PERMISSION_CATALOG[permission].group === 'intercom' ? 'intercom' : null;
}

/** Права без выключенных функций — порядок сохраняется. */
export function withoutDisabledFeatures<P extends Permission>(
  permissions: readonly P[],
  features: Features,
): P[] {
  return permissions.filter((permission) => {
    const feature = permissionFeature(permission);
    return feature === null || features[feature];
  });
}

/** Проверяет, что строка — известное право. */
export function isPermission(value: string): value is Permission {
  return value in PERMISSION_CATALOG;
}

/**
 * Проверяет, что выдаваемые права не выходят за пределы имеющихся.
 * Возвращает список недопустимых прав — он попадает в текст ошибки,
 * чтобы оператор понимал, чего именно ему не хватает.
 */
export function findExcessPermissions(
  granted: readonly string[],
  available: ReadonlySet<Permission>,
): Permission[] {
  return [...expandPermissions(granted)].filter((permission) => !available.has(permission));
}

/** Одна группа каталога вместе с правами, которые в неё входят. */
export interface PermissionGroupEntry {
  readonly group: PermissionGroup;
  readonly title: string;
  readonly permissions: readonly Permission[];
}

/**
 * Каталог, сгруппированный по `PERMISSION_GROUPS`, в порядке их объявления.
 *
 * Нужен там, где права показываются человеку: отладочный вывод и форма
 * выдачи прав (шаг 32) — обоим одинаково не подходит плоский список
 * без заголовков разделов.
 */
export function groupPermissionsByCategory(): PermissionGroupEntry[] {
  return (Object.entries(PERMISSION_GROUPS) as [PermissionGroup, string][]).map(
    ([group, title]) => ({
      group,
      title,
      permissions: ALL_PERMISSIONS.filter(
        (permission) => PERMISSION_CATALOG[permission].group === group,
      ),
    }),
  );
}
