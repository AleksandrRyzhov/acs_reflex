/**
 * Тексты интерфейса — секции `positions`, `territories`, `departments`, `schedules`, `accessGroups`. Правила
 * словаря — `ui/index.ts`.
 */

import type { PlacementDirection, PlacementImpactGroup } from '../../schemas/territory';
import { OUTSIDE } from './internal';
import { pluralizeDoors, pluralizeEmployees, pluralizeMoves } from './format';

/** Направление источника прохода в описании размещения (шаг 131). */
const PLACEMENT_DIRECTION_LABELS: Record<PlacementDirection, string> = {
  in: 'вход',
  out: 'выход',
};

/** Справочник должностей (шаг 46) — копия структуры экрана устройств. */
export const positionsMessages = {
  title: 'Должности',
  create: 'Добавить должность',
  createTitle: 'Новая должность',
  editTitle: 'Изменение должности',
  confirmDeleteTitle: 'Удаление должности',
  columnName: 'Название',
  columnUpdatedAt: 'Изменено',
  empty: 'Должностей пока нет',
  name: 'Название',
  created: 'Должность создана',
  updated: 'Должность изменена',
  deleted: 'Должность удалена',
  confirmDeleteMessage: (name: string) =>
    `Должность «${name}» будет удалена. У сотрудников с этой должностью поле «Должность» будет очищено`,
} as const;

/** Зоны объекта и размещение дверей (этап 3, шаги 131–132). */
export const territoriesMessages = {
  /** Экран «Территории» (шаг 132). */
  title: 'Территории',
  description: 'Зоны объекта и двери между ними: куда ведёт дверь и что считать входом, а что выходом',
  create: 'Новая зона',
  createTitle: 'Новая зона',
  editTitle: 'Изменение зоны',
  name: 'Название',
  namePlaceholder: 'Например: Офис, Склад, Серверная',
  zoneDescription: 'Описание',
  descriptionCounter: (length: number, max: number) => `${length} / ${max}`,
  created: 'Зона создана',
  updated: 'Зона изменена',
  hidden: 'Зона скрыта',
  restored: 'Зона восстановлена',
  zonesTitle: 'Зоны',
  search: 'Поиск зоны',
  nothingFound: 'Ничего не найдено',
  noZone: 'Без зоны',
  noZoneDescription: 'Двери, которые ещё не поставлены в зону: никого не пускают, а проходы через них попадают в журнал без направления',
  /** Бейдж числа дверей у зоны (aria-label и подсказка). */
  doorCount: (count: number) => `Дверей: ${count}`,
  hiddenZones: 'Скрытые зоны',
  hiddenZonesCount: (count: number) => `Скрытые зоны (${count})`,
  hiddenEmpty: 'Скрытых зон нет',
  restore: 'Восстановить',
  allZones: 'Все зоны',
  zoneActions: 'Действия с зоной',
  hide: 'Скрыть',
  confirmHideTitle: 'Скрытие зоны',
  confirmHideMessage: (name: string) =>
    `Зона «${name}» будет скрыта. Проходы через двери зоны останутся в журнале с её именем`,
  addDoor: 'Добавить дверь',
  columnDevice: 'Устройство',
  columnTerminal: 'Терминал',
  columnButton: 'Кнопка',
  notCounted: 'не учитывается',
  editPlacement: 'Изменить размещение',
  removeFromZone: 'Убрать из зоны',
  place: 'Разместить',
  confirmRemoveTitle: 'Убрать дверь из зоны',
  confirmRemoveMessage: (device: string, zone: string) =>
    `«${device}» больше не будет дверью зоны «${zone}». Новые проходы через неё попадут в журнал без направления`,
  removedFromZone: 'Дверь убрана из зоны',
  emptyZone: 'В зоне пока нет дверей',
  noUnplaced: 'Все двери размещены по зонам',
  empty: 'Зон пока нет',
  emptyHint: 'Зона — часть объекта: офис, склад, серверная. Дверь ведёт в зону — так система знает, куда прошёл человек',
  zoneGone: 'Зона скрыта или удалена',
  /** Окно размещения двери (шаг 132; его же открывает карточка устройства, шаг 133). */
  placementTitle: 'Размещение двери',
  placementTitleOf: (device: string) => `Размещение двери «${device}»`,
  device: 'Устройство',
  devicePlaceholder: 'Выберите устройство',
  deviceCurrently: (zone: string) => `сейчас: ${zone}`,
  noDevices: 'Устройств нет',
  zone: 'Зона двери',
  zonePlaceholder: 'Выберите зону',
  outer: 'Вторая сторона',
  terminal: 'Терминал (лицо, карта, QR, пин)',
  button: 'Кнопка выхода',
  directionIn: 'Вход',
  directionOut: 'Выход',
  directionNone: 'Не учитывать',
  directionNoneHint: 'Проходы попадут в журнал без направления',
  buttonHint: 'Кнопка не знает, кто вышел: в журнале будет выход без сотрудника, в учёт времени он не попадёт.',
  placementSaved: 'Размещение сохранено',
  /** Последствия размещения до сохранения (шаг 138). */
  impactTitle: 'Доступ',
  impactNone: 'Доступ через эту дверь не изменится',
  impactLoading: 'Считаем, кого затронет…',
  impactGains: (groups: readonly PlacementImpactGroup[]) => `Начнёт пускать: ${impactList(groups)}`,
  impactLosses: (groups: readonly PlacementImpactGroup[]) => `Перестанет пускать: ${impactList(groups)}`,
  /** Подтверждение «Убрать из зоны»: «Дверь перестанет пускать: Склад (30 чел.)». */
  removeImpactLosses: (groups: readonly PlacementImpactGroup[]) => `Дверь перестанет пускать: ${impactList(groups)}`,
  confirmLossTitle: 'Сотрудники потеряют доступ',
  /** «30 сотрудников перестанут проходить через «Главный вход». …» */
  confirmLossMessage: (count: number, device: string) => {
    const single = count % 10 === 1 && count % 100 !== 11;
    return (
      `${count} ${pluralizeEmployees(count)} ${single ? 'перестанет' : 'перестанут'} проходить через «${device}». ` +
      'Терминал получит изменения в течение нескольких секунд'
    );
  },
  confirmLossSave: 'Сохранить',
  outside: OUTSIDE,
  /** «Снаружи → Офис»; `null` — снаружи. */
  movement: (from: string | null, to: string | null): string => `${from ?? OUTSIDE} → ${to ?? OUTSIDE}`,
  /** Скрытая зона в направлении журнала и фотоконтроля (шаг 135). */
  hiddenZoneName: (name: string) => `${name} (скрыта)`,
  /**
   * {placement} события device.placementChanged. Имя зоны не склоняется (как ФИО):
   * «дверь зоны «Офис» со стороны «Снаружи»: терминал — вход, кнопка — выход».
   */
  placementSummary: (p: {
    zone: string | null;
    outer: string | null;
    terminal: PlacementDirection | null;
    button: PlacementDirection | null;
  }): string => {
    if (p.zone === null) return 'не размещено';
    const direction = (value: PlacementDirection | null) => (value === null ? 'не учитывается' : PLACEMENT_DIRECTION_LABELS[value]);
    return `дверь зоны «${p.zone}» со стороны «${p.outer ?? OUTSIDE}»: терминал — ${direction(p.terminal)}, кнопка — ${direction(p.button)}`;
  },
} as const;

/** Дерево подразделений (шаг 50). */
export const departmentsMessages = {
  title: 'Подразделения',
  create: 'Добавить подразделение',
  createTitle: 'Новое подразделение',
  createChildTitle: 'Новое вложенное подразделение',
  editTitle: 'Переименование подразделения',
  confirmDeleteTitle: 'Удаление подразделения',
  empty: 'Подразделений пока нет',
  name: 'Название',
  created: 'Подразделение создано',
  updated: 'Подразделение переименовано',
  deleted: 'Подразделение удалено',
  confirmDeleteMessage: (name: string) => `Подразделение «${name}» будет удалено`,
  /** Пункты меню узла дерева. */
  menuAddChild: 'Добавить вложенное',
  menuRename: 'Переименовать',
  menuDelete: 'Удалить',
  menuActions: 'Действия с подразделением',
  /** Шаг 152: назначение графика работы — шторка с историей. */
  menuWorkSchedule: 'График работы…',
  expand: 'Развернуть',
  collapse: 'Свернуть',
  childCountHint: (count: number) => `Вложенных подразделений: ${count}`,
  /**
   * Массовое редактирование структуры: перетаскивание мышью, пальцем или
   * с клавиатуры, изменения применяются одной кнопкой «Сохранить».
   */
  restructure: 'Массовое редактирование',
  restructureTitle: 'Редактирование структуры',
  restructureHint:
    'Перетаскивайте подразделения мышью за строку или пальцем за ручку справа: на строку — чтобы вложить, ' +
    'между строками — чтобы поставить рядом. ' +
    'Изменения применятся после сохранения.',
  restructureKeyboardHint: 'С клавиатуры: фокус на ручке, ↑ ↓ — порядок, → — вложить в соседа сверху, ← — вынести на уровень выше.',
  restructureChanges: (count: number) =>
    count === 0 ? 'Изменений нет' : `${count} ${pluralizeMoves(count)}`,
  restructureUndo: 'Отменить шаг',
  restructureSave: 'Сохранить структуру',
  /** Та же кнопка на узком экране. */
  restructureSaveShort: 'Сохранить',
  restructureSaving: (done: number, total: number) => `Сохранение… ${done} из ${total}`,
  restructureSaved: 'Структура подразделений сохранена',
  restructurePartial: (applied: number, total: number) =>
    `Применено ${applied} из ${total} — остальные перемещения не сохранены. Дерево обновлено с сервера.`,
  restructureStaleTitle: 'Структуру изменил другой пользователь',
  restructureStale: 'Пока вы редактировали, подразделения изменились. Начните заново, чтобы не затереть чужие изменения.',
  restructureStaleShort: 'Начните заново, чтобы не затереть чужие изменения',
  restructureHelp: 'Как перемещать',
  restructureRestart: 'Начать заново',
  restructureLeaveTitle: 'Несохранённые изменения',
  restructureLeaveMessage: 'Перемещения подразделений не сохранены и будут потеряны.',
  restructureLeaveConfirm: 'Уйти без сохранения',
  restructureDiscardTitle: 'Отменить изменения?',
  restructureDiscardMessage: (count: number) => `Будет отброшено: ${count} ${pluralizeMoves(count)}.`,
  restructureDiscardConfirm: 'Отбросить',
  restructureMoved: 'Перемещено',
  dragHandle: (name: string) => `Переместить «${name}»`,
  dropRefusedCycle: 'Нельзя вложить подразделение в самого себя',
  dropRefusedNameTaken: 'Здесь уже есть подразделение с таким названием',
  /** Число сотрудников у узла дерева (шаг 60) — бейдж считает поддерево, подсказка — прямых. */
  personaCountDirectHint: (direct: number) => `Прямо в подразделении: ${direct}`,
} as const;

/** Расписания: список (шаг 53, по образцу шага 45) и редактор недели. */
export const schedulesMessages = {
  title: 'Расписания',
  create: 'Добавить расписание',
  createTitle: 'Новое расписание',
  editTitle: 'Изменение расписания',
  confirmDeleteTitle: 'Удаление расписания',
  columnName: 'Название',
  columnDescription: 'Описание',
  columnIntervalCount: 'Интервалов',
  columnAccessGroupCount: 'В группах доступа',
  columnUpdatedAt: 'Изменено',
  empty: 'Расписаний пока нет',
  /** Заглушка для пустого описания в таблице. */
  emptyDescription: '—',
  name: 'Название',
  description: 'Описание',
  created: 'Расписание создано',
  updated: 'Расписание изменено',
  deleted: 'Расписание удалено',
  confirmDeleteMessage: (name: string) => `Расписание «${name}» будет удалено`,
  save: 'Сохранить',
  cancel: 'Отмена',
  /** Быстрые действия над всей неделей. */
  allDay: 'Круглосуточно',
  clearAll: 'Очистить всё',
  /** Меню и поля строки дня. */
  addInterval: 'Добавить интервал',
  maxIntervalsReached: (max: number) => `Не больше ${max} интервалов в день`,
  dayMenu: 'Меню дня',
  copyToWeekdays: 'Копировать на будни',
  copyToAllDays: 'Копировать на все дни',
  clearDay: 'Очистить день',
  removeInterval: 'Удалить интервал',
  timePlaceholder: 'ЧЧ:ММ',
  invalidTimeFormat: 'Формат ЧЧ:ММ',
  /** Текст совпадает с overlapMessage в saveScheduleSchema — та же формулировка для клиентской и серверной проверки. */
  overlapMessage: (start: string, end: string) => `Пересекается с интервалом ${start}–${end}`,
} as const;

/** Группы доступа: список (шаг 56, по образцу шага 45) и форма состава. */
export const accessGroupsMessages = {
  title: 'Группы доступа',
  create: 'Добавить группу',
  createTitle: 'Новая группа доступа',
  editTitle: 'Изменение группы доступа',
  confirmDeleteTitle: 'Удаление группы доступа',
  columnName: 'Название',
  columnDescription: 'Описание',
  columnZoneCount: 'Зоны',
  columnDoorCount: 'Двери',
  columnUpdatedAt: 'Изменено',
  empty: 'Групп доступа пока нет',
  emptyDescription: '—',
  name: 'Название',
  description: 'Описание',
  created: 'Группа доступа создана',
  updated: 'Группа доступа изменена',
  deleted: 'Группа доступа удалена',
  confirmDeleteMessage: (name: string) => `Группа доступа «${name}» будет удалена`,
  /** Счётчик рядом с кнопкой добавления — лимит терминалов Hikvision (128 групп). */
  usage: (n: number, max: number) => `Групп: ${n} из ${max}`,
  limitReachedHint: 'Достигнут предел количества групп',
  /** Состав группы — строки «зона + расписание + все двери / выбранные» (шаг 137). */
  zonesTitle: 'Зоны и расписания',
  addZone: 'Добавить зону',
  columnZone: 'Зона',
  columnSchedule: 'Расписание',
  removeZone: 'Убрать зону из группы',
  allDoors: (count: number) => `Все двери (${count})`,
  selectedDoors: 'Выбранные',
  zoneWithoutDoors: 'В зоне нет дверей — строка пока никого не пускает',
  doorsTotal: (count: number) => `Группа пускает через ${count} ${pluralizeDoors(count)}`,
  /** Подсказки при пустых справочниках зон/расписаний — со ссылкой, если есть право на раздел. */
  noZonesHint: 'Сначала добавьте зону и разместите в ней двери в разделе «Территории»',
  noZonesHintLink: 'Перейти к территориям',
  noSchedulesHint: 'Сначала добавьте расписание в разделе «Расписания»',
  noSchedulesHintLink: 'Перейти к расписаниям',
} as const;

/** «Уборка (4 чел.), Офис (120 чел.)» — группы в предпросмотре размещения (шаг 138). */
function impactList(groups: readonly PlacementImpactGroup[]): string {
  return groups.map((group) => `${group.name} (${group.personaCount} чел.)`).join(', ');
}
