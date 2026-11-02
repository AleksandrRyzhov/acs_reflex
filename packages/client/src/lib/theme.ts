import {
  ActionIcon,
  Alert,
  Anchor,
  AppShell,
  alpha,
  Badge,
  Button,
  Card,
  Checkbox,
  type CSSVariablesResolver,
  Drawer,
  Indicator,
  Menu,
  Modal,
  NavLink,
  Notification,
  Pagination,
  Paper,
  Popover,
  Radio,
  Spoiler,
  SegmentedControl,
  Stepper,
  Table,
  Tabs,
  Timeline,
  Tooltip,
  createTheme,
  isVirtualColor,
  type MantineColorsTuple,
  virtualColor,
} from '@mantine/core';

/**
 * Тема оформления «Рефлекс 2026 · Сумерки» (тема Dusk из скилла Hallmark, ADR-0040).
 *
 * Интерфейс СКУД — рабочий инструмент охраны и кадровой службы: плотные
 * таблицы, много данных, смены по 12 часов. Отсюда правила:
 *
 *  - спокойная база и один акцент — барвинок; второй сигнал — абрикос
 *    («ждёт, внимание»). Цветом выделяется только то, что требует внимания
 *    или действия;
 *  - «холст + поверхности»: в тёмной — сланец, карточки на ступень светлее;
 *    в светлой — «кость», карточки почти белые. Блоки читаются без жирных рамок;
 *  - тёмная тема — основная (пост охраны ночью), светлая — полноценная, не инверсия;
 *  - то, что парит (меню, уведомления, плавающая панель, карточка входа), —
 *    дымчатое стекло со светлой верхней кромкой;
 *  - тихая обвязка, громкое состояние (ревизия 2026-10): рамки без теней,
 *    таблицы без «зебры», ссылки в таблицах — цветом текста, действия строки
 *    серые до наведения. Цвет на экране значит «статус» или «главное действие».
 *
 * Шкалы построены в OKLCH и переведены в hex: цветовые функции Mantine
 * (alpha, autoContrast) oklch не разбирают.
 *
 * Правила для новых экранов — docs/ui/DESIGN.md.
 */

/**
 * Акцент — барвинок (тон 274°), две шкалы под одним именем `brand` (virtualColor).
 * Светлая тема: [6] — кнопка с белым текстом (5,2:1). Тёмная: [6] — светлый барвинок
 * Dusk (oklch 77% 0.10) с тёмным текстом (8,3:1): в сумерках акцент светится, а не давит.
 * Не синий: синий — статус «в процессе», его шкала сдвинута к лазури (232°).
 */
const periwinkle: MantineColorsTuple = [
  '#f4f6fe',
  '#e5eaff',
  '#d0d9fd',
  '#b8c5f7',
  '#9baaea',
  '#7989d8',
  '#5766bc',
  '#434f9f',
  '#343d7f',
  '#242b5b',
];

const periwinkleNight: MantineColorsTuple = [
  '#f2f5ff',
  '#e5eaff',
  '#d9e0fb',
  '#c9d4fe',
  '#bac7ff',
  '#acbbfd',
  '#a0b0f4',
  '#8292df',
  '#5e6cc0',
  '#3e4999',
];

const brand = virtualColor({ name: 'brand', light: 'periwinkle', dark: 'periwinkleNight' });

/**
 * Нейтральный: светлый конец — тёплая «кость» (холст и рамки светлой темы),
 * тёмный — сланец (текст и подписи). [6] на холсте — 6:1.
 */
const gray: MantineColorsTuple = [
  '#f9f6f3',
  '#f3efea',
  '#e9e4dd',
  '#d9d5cf',
  '#aeb1b8',
  '#82868f',
  '#565b64',
  '#3d424d',
  '#252933',
  '#151820',
];

/**
 * Сланец: [8] — холст, [7] — поверхности (карточки, таблицы), [6] — вложенное и поля,
 * [5] — рамки, [2] — подписи (6,7:1 к поверхности), [0] — текст, тёплый белый.
 */
const dark: MantineColorsTuple = [
  '#f4f1ed',
  '#caced4',
  '#999fa9',
  '#656972',
  '#393d46',
  '#2a2e36',
  '#1e212a',
  '#151820',
  '#0e1017',
  '#020309',
];

/*
 * Статусы — свои шкалы той же светлоты, что барвинок, чтобы ни один не «кричал»
 * громче соседей; у всех [6] с белым текстом — не меньше 4,5:1.
 * Оранжевый — абрикос Dusk ([3] = oklch 83% 0.095 62): «внимание, ждёт».
 */
const orange: MantineColorsTuple = [
  '#fef3e9',
  '#ffe2ca',
  '#fccda5',
  '#f4ba87',
  '#eca161',
  '#df853d',
  '#b75319',
  '#9a4215',
  '#7d3414',
  '#602711',
];

const red: MantineColorsTuple = [
  '#fef2f1',
  '#ffdfdd',
  '#fcc4c1',
  '#f8a4a1',
  '#f18381',
  '#e6625f',
  '#cf413d',
  '#b32e2d',
  '#942222',
  '#721c1b',
];

const green: MantineColorsTuple = [
  '#ebfaf0',
  '#d0f2dd',
  '#b1e6c6',
  '#8ed7ad',
  '#69c492',
  '#3ead76',
  '#0e8050',
  '#076941',
  '#0c5635',
  '#0a4027',
];

const blue: MantineColorsTuple = [
  '#ecf7fe',
  '#d2edfc',
  '#addcf5',
  '#84c8eb',
  '#59b3e2',
  '#239ad3',
  '#057db4',
  '#046798',
  '#00537c',
  '#003f60',
];

export const theme = createTheme({
  primaryColor: 'brand',
  primaryShade: { light: 6, dark: 6 },
  colors: { brand, periwinkle, periwinkleNight, gray, dark, orange, red, green, blue },
  white: '#ffffff',
  // Сланцевые чернила Dusk (oklch 22% 0.022 268): текст светлой темы и текст на светлом барвинке.
  black: '#161a25',
  defaultRadius: 'md',
  radius: {
    xs: '4px',
    sm: '6px',
    md: '10px',
    lg: '16px',
    xl: '18px',
  },
  cursorType: 'pointer',
  focusRing: 'auto',
  autoContrast: true,
  // Wix Madefor — в бандле (ADR-0040): Display — заголовки тихой средней жирности, Text — всё остальное.
  // Кириллица в обоих, цифры табличные. Системный стек — запасной.
  fontFamily:
    '"Wix Madefor Text Variable", "Segoe UI Variable Text", "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Noto Sans", Ubuntu, Cantarell, "Helvetica Neue", Arial, system-ui, sans-serif',
  fontFamilyMonospace:
    '"JetBrains Mono", "Cascadia Mono", "SF Mono", ui-monospace, Menlo, Consolas, "Liberation Mono", monospace',
  headings: {
    fontFamily:
      '"Wix Madefor Display Variable", "Segoe UI Variable Display", "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Noto Sans", Ubuntu, Cantarell, "Helvetica Neue", Arial, system-ui, sans-serif',
    // Заголовки негромкие: в Dusk громкие — данные и состояние, а не шапки.
    fontWeight: '500',
    sizes: {
      h1: { fontSize: '1.875rem', lineHeight: '1.15' },
      h2: { fontSize: '1.5rem', lineHeight: '1.2' },
      h3: { fontSize: '1.125rem', lineHeight: '1.3' },
      h4: { fontSize: '1rem', lineHeight: '1.4' },
      h5: { fontSize: '0.875rem', lineHeight: '1.45' },
      h6: { fontSize: '0.75rem', lineHeight: '1.5' },
    },
  },
  // Тени — переменными: в тёмной теме они глубже и сланцевые, в светлой — лёгкие (cssVariablesResolver).
  shadows: {
    xs: 'var(--rx-shadow-xs)',
    sm: 'var(--rx-shadow-sm)',
    md: 'var(--rx-shadow-md)',
    lg: 'var(--rx-shadow-lg)',
    xl: 'var(--rx-shadow-xl)',
  },
  components: {
    // Кнопки — «пилюли», как в Dusk; поля ввода остаются со скруглением md.
    Button: Button.extend({
      defaultProps: { size: 'sm', radius: 'xl' },
      classNames: { root: 'rx-button' },
    }),
    ActionIcon: ActionIcon.extend({
      defaultProps: { variant: 'subtle', color: 'gray' },
    }),
    Badge: Badge.extend({
      defaultProps: { variant: 'light', radius: 'xl' },
      classNames: { root: 'rx-badge' },
    }),
    Card: Card.extend({
      defaultProps: { radius: 'lg', padding: 'lg' },
      classNames: { root: 'rx-surface' },
    }),
    Paper: Paper.extend({
      defaultProps: { radius: 'lg' },
      classNames: { root: 'rx-paper' },
    }),
    Table: Table.extend({
      defaultProps: { verticalSpacing: 'xs', horizontalSpacing: 'sm' },
      classNames: { table: 'rx-table' },
    }),
    // Ссылка внутри таблицы — цветом текста (rx-table .rx-anchor): столбец синих ФИО
    // и устройств превращал каждую таблицу в пёструю простыню.
    Anchor: Anchor.extend({
      classNames: { root: 'rx-anchor' },
    }),
    Alert: Alert.extend({
      defaultProps: { variant: 'light', radius: 'md' },
      classNames: { root: 'rx-alert' },
    }),
    Modal: Modal.extend({
      defaultProps: {
        radius: 'lg',
        centered: true,
        overlayProps: { backgroundOpacity: 0.5, blur: 4 },
        transitionProps: { transition: 'pop', duration: 160 },
      },
      classNames: { content: 'rx-overlay', title: 'rx-overlay-title', body: 'rx-overlay-body' },
    }),
    Drawer: Drawer.extend({
      defaultProps: {
        overlayProps: { backgroundOpacity: 0.45, blur: 3 },
      },
      classNames: { content: 'rx-overlay', title: 'rx-overlay-title', body: 'rx-overlay-body' },
    }),
    Menu: Menu.extend({
      defaultProps: { radius: 'md', shadow: 'lg', transitionProps: { transition: 'pop-top-right', duration: 120 } },
      classNames: { dropdown: 'rx-popover rx-glass' },
    }),
    Popover: Popover.extend({
      defaultProps: { radius: 'md', shadow: 'lg' },
      classNames: { dropdown: 'rx-popover rx-glass' },
    }),
    Spoiler: Spoiler.extend({
      classNames: { control: 'rx-spoiler-control' },
    }),
    Tooltip: Tooltip.extend({
      defaultProps: { radius: 'sm', openDelay: 250, withArrow: true, arrowSize: 6 },
    }),
    Notification: Notification.extend({
      defaultProps: { radius: 'lg', withBorder: true },
      classNames: { root: 'rx-notification rx-glass' },
    }),
    NavLink: NavLink.extend({
      classNames: { root: 'rx-navlink', section: 'rx-navlink-section' },
    }),
    SegmentedControl: SegmentedControl.extend({
      defaultProps: { radius: 'xl' },
    }),
    Tabs: Tabs.extend({
      defaultProps: { radius: 'md' },
    }),
    AppShell: AppShell.extend({
      classNames: { main: 'rx-main' },
    }),
    // Эти компоненты считают цвет текста на акценте один раз, по светлой теме, и в тёмной
    // ставили белый на светлый барвинок. Берём контраст виртуального brand — он свой у каждой темы.
    Checkbox: Checkbox.extend({
      vars: (_t, props) => (onBrand(props.color) && !props.iconColor ? { root: { '--checkbox-icon-color': BRAND_CONTRAST } } : { root: {} }),
    }),
    Radio: Radio.extend({
      vars: (_t, props) => (onBrand(props.color) && !props.iconColor ? { root: { '--radio-icon-color': BRAND_CONTRAST } } : { root: {} }),
    }),
    Pagination: Pagination.extend({
      vars: (_t, props) => (onBrand(props.color) ? { root: { '--pagination-active-color': BRAND_CONTRAST } } : { root: {} }),
    }),
    Indicator: Indicator.extend({
      vars: (_t, props) => (onBrand(props.color) ? { root: { '--indicator-text-color': BRAND_CONTRAST } } : { root: {} }),
    }),
    Timeline: Timeline.extend({
      vars: (_t, props) => (onBrand(props.color) ? { root: { '--tl-icon-color': BRAND_CONTRAST } } : { root: {} }),
    }),
    Stepper: Stepper.extend({
      vars: (_t, props) => (onBrand(props.color) ? { root: { '--stepper-icon-color': BRAND_CONTRAST } } : { root: {} }),
    }),
  },
});

const BRAND_CONTRAST = 'var(--mantine-color-brand-contrast)';

function onBrand(color: unknown): boolean {
  return color === undefined || color === 'brand';
}

/**
 * Свои переменные поверх Mantine: холст, поверхности, стекло и тени.
 * Mantine красит карточки цветом `body`, поэтому холст — отдельной переменной.
 */
export const cssVariablesResolver: CSSVariablesResolver = (t) => ({
  variables: {
    '--rx-header-height': '60px',
    '--rx-navbar-width': '260px',
    '--rx-glass-blur': '22px',
  },
  light: {
    // Холст — «кость» Dusk (well), карточки — почти белые (card): один белый лист на костяной подложке.
    '--mantine-color-body': '#fffdfb',
    '--rx-canvas': t.colors.gray[1],
    '--rx-surface': '#fffdfb',
    '--rx-surface-muted': t.colors.gray[0],
    '--rx-border': t.colors.gray[2],
    '--rx-border-strong': t.colors.gray[3],
    '--rx-text-subtle': t.colors.gray[6],
    // Меню и шапка — того же цвета, что холст: обвязка — один спокойный план, на нём белые блоки данных.
    '--rx-sidebar': t.colors.gray[1],
    '--rx-nav-active': '#fffdfb',
    // Стекло на светлом — матовая белая плёнка; кромка — тонкая тёмная линия, светлая на белом не видна.
    '--rx-glass': alpha('#fffdfb', 0.82),
    '--rx-glass-edge': `inset 0 1px 0 ${alpha('#ffffff', 0.9)}, inset 0 0 0 1px ${alpha(t.colors.gray[9], 0.08)}`,
    '--rx-shadow-xs': `0 1px 2px ${alpha(t.colors.gray[9], 0.05)}`,
    '--rx-shadow-sm': `0 1px 3px ${alpha(t.colors.gray[9], 0.08)}, 0 1px 2px ${alpha(t.colors.gray[9], 0.04)}`,
    '--rx-shadow-md': `0 6px 16px -4px ${alpha(t.colors.gray[9], 0.1)}`,
    '--rx-shadow-lg': `0 16px 32px -12px ${alpha(t.colors.gray[9], 0.18)}`,
    '--rx-shadow-xl': `0 32px 64px -28px ${alpha(t.colors.gray[9], 0.32)}`,
    '--mantine-color-default-border': t.colors.gray[3],
  },
  dark: {
    ...darkTints(t),
    '--mantine-color-body': t.colors.dark[7],
    // Наведение на главную кнопку — светлее, а не темнее (accent-hi Dusk): кнопка «загорается».
    '--mantine-color-brand-filled-hover': periwinkleNight[4],
    '--rx-canvas': t.colors.dark[8],
    '--rx-surface': t.colors.dark[7],
    '--rx-surface-muted': t.colors.dark[6],
    '--rx-border': t.colors.dark[5],
    '--rx-border-strong': t.colors.dark[4],
    '--rx-text-subtle': t.colors.dark[2],
    '--rx-sidebar': t.colors.dark[8],
    '--rx-nav-active': alpha('#ffffff', 0.06),
    // Дымчатое стекло Dusk: сланец на 58–72 % и светлая верхняя кромка — без неё стекло читается как дыра.
    '--rx-glass': alpha(t.colors.dark[7], 0.72),
    '--rx-glass-edge': `inset 0 1px 0 ${alpha('#ffffff', 0.1)}, inset 0 0 0 1px ${alpha('#ffffff', 0.06)}`,
    '--rx-shadow-xs': `0 1px 2px ${alpha(t.colors.dark[9], 0.4)}`,
    '--rx-shadow-sm': `0 1px 3px ${alpha(t.colors.dark[9], 0.45)}`,
    '--rx-shadow-md': `0 8px 20px -6px ${alpha(t.colors.dark[9], 0.55)}`,
    '--rx-shadow-lg': `0 20px 40px -16px ${alpha(t.colors.dark[9], 0.7)}`,
    '--rx-shadow-xl': `0 40px 80px -32px ${alpha(t.colors.dark[9], 0.8)}`,
    '--mantine-color-default-border': t.colors.dark[4],
  },
});

/**
 * Тёмная тема: «светлые» варианты (light — бейджи, алерты, кнопки variant="light")
 * полупрозрачным тинтом, а не сплошным затемнённым цветом, как в Mantine 9 по
 * умолчанию — сплошной тёмно-красный алерт на ночном посту слепит и выглядит тяжело.
 * Виртуальный `brand` берёт тинт своей тёмной шкалы.
 */
function darkTints(t: Parameters<CSSVariablesResolver>[0]): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(t.colors)) {
    if (name === 'dark') continue;
    const shades = isVirtualColor(value) ? t.colors[value.dark] : value;
    if (!shades) continue;
    vars[`--mantine-color-${name}-light`] = alpha(shades[5], 0.16);
    vars[`--mantine-color-${name}-light-hover`] = alpha(shades[5], 0.24);
    vars[`--mantine-color-${name}-light-color`] = shades[2];
  }
  return vars;
}
