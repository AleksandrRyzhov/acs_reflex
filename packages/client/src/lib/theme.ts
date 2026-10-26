import {
  ActionIcon,
  Alert,
  Anchor,
  AppShell,
  alpha,
  Badge,
  Button,
  Card,
  type CSSVariablesResolver,
  Drawer,
  Menu,
  Modal,
  NavLink,
  Notification,
  Paper,
  Popover,
  Spoiler,
  SegmentedControl,
  Table,
  Tabs,
  Tooltip,
  createTheme,
  type MantineColorsTuple,
} from '@mantine/core';

/**
 * Тема оформления «Рефлекс 2026».
 *
 * Интерфейс СКУД — рабочий инструмент охраны и кадровой службы: плотные
 * таблицы, много данных, смены по 12 часов. Отсюда правила:
 *
 *  - спокойная нейтральная база (холодный серый) и один акцентный цвет —
 *    цветом выделяется только то, что требует внимания или действия;
 *  - «холст + поверхности»: фон страницы чуть темнее карточек и таблиц,
 *    поэтому блоки читаются без жирных рамок и теней;
 *  - тёмная тема — полноценная, не инверсия: пост охраны ночью;
 *  - тихая обвязка, громкое состояние (ревизия 2026-10): рамки без теней,
 *    таблицы без «зебры», ссылки в таблицах — цветом текста, действия строки
 *    серые до наведения. Цвет на экране значит «статус» или «главное действие».
 *
 * Правила для новых экранов — docs/ui/DESIGN.md.
 */

/**
 * Акцент «Рефлекс» — индиго (ADR-0038). Не синий: синий — цвет статуса «в процессе»,
 * и акцент, совпадавший с ним, путал кнопку со статусом; ни один статус не фиолетовый.
 * Шкала построена в OKLCH (тон 277°), шестой оттенок к белому — 5,5:1 (AA для текста).
 */
const brand: MantineColorsTuple = [
  '#f5f6fe',
  '#e6eafe',
  '#cbd3ff',
  '#a9b4fe',
  '#8792ff',
  '#6b71f6',
  '#5657dd',
  '#4747bc',
  '#3a3b99',
  '#2d2f77',
];

/** Нейтральный холодный серый: рамки, подписи, фон холста. */
const gray: MantineColorsTuple = [
  '#f7f8fa',
  '#f0f2f5',
  '#e8ebf0',
  '#dde1e8',
  '#b9bfcb',
  '#8b93a3',
  '#626b7b',
  '#474e5c',
  '#2f3541',
  '#1b1f27',
];

/**
 * Тёмная шкала: [7] — поверхности (карточки, таблицы, шапка), [8] — холст,
 * [4] — рамки, [0] — основной текст. Холст темнее поверхностей — как в светлой.
 */
const dark: MantineColorsTuple = [
  '#d5d9e1',
  '#aab1be',
  '#7e8696',
  '#5b6373',
  '#353b47',
  '#2a2f39',
  '#1f232b',
  '#171a21',
  '#101217',
  '#0b0c10',
];

export const theme = createTheme({
  primaryColor: 'brand',
  // В тёмной — тот же шестой: у пятого белый текст кнопки давал 3,9:1, меньше AA.
  primaryShade: { light: 6, dark: 6 },
  colors: { brand, gray, dark },
  white: '#ffffff',
  black: '#11141a',
  defaultRadius: 'md',
  radius: {
    xs: '4px',
    sm: '6px',
    md: '8px',
    lg: '12px',
    xl: '16px',
  },
  cursorType: 'pointer',
  focusRing: 'auto',
  autoContrast: true,
  // Golos Text — в бандле (ADR-0038): кириллица рисовалась изначально, а не дорисована к латинице;
  // узкий — в плотной таблице помещается больше; табличные цифры есть. Системный стек — запасной.
  fontFamily:
    '"Golos Text Variable", "Segoe UI Variable Text", "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Noto Sans", Ubuntu, Cantarell, "Helvetica Neue", Arial, system-ui, sans-serif',
  fontFamilyMonospace:
    '"JetBrains Mono", "Cascadia Mono", "SF Mono", ui-monospace, Menlo, Consolas, "Liberation Mono", monospace',
  headings: {
    fontFamily:
      '"Golos Text Variable", "Segoe UI Variable Display", "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Noto Sans", Ubuntu, Cantarell, "Helvetica Neue", Arial, system-ui, sans-serif',
    fontWeight: '650',
    sizes: {
      h1: { fontSize: '1.875rem', lineHeight: '1.2' },
      h2: { fontSize: '1.5rem', lineHeight: '1.25' },
      h3: { fontSize: '1.125rem', lineHeight: '1.35' },
      h4: { fontSize: '1rem', lineHeight: '1.4' },
      h5: { fontSize: '0.875rem', lineHeight: '1.45' },
      h6: { fontSize: '0.75rem', lineHeight: '1.5' },
    },
  },
  shadows: {
    xs: '0 1px 2px rgb(16 24 40 / 0.05)',
    sm: '0 1px 3px rgb(16 24 40 / 0.08), 0 1px 2px rgb(16 24 40 / 0.04)',
    md: '0 4px 12px -2px rgb(16 24 40 / 0.10), 0 2px 4px -2px rgb(16 24 40 / 0.05)',
    lg: '0 12px 24px -6px rgb(16 24 40 / 0.14), 0 4px 8px -4px rgb(16 24 40 / 0.06)',
    xl: '0 24px 48px -12px rgb(16 24 40 / 0.22)',
  },
  components: {
    Button: Button.extend({
      defaultProps: { size: 'sm' },
      classNames: { root: 'rx-button' },
    }),
    ActionIcon: ActionIcon.extend({
      defaultProps: { variant: 'subtle', color: 'gray' },
    }),
    Badge: Badge.extend({
      defaultProps: { variant: 'light', radius: 'sm' },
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
        overlayProps: { backgroundOpacity: 0.4, blur: 3 },
        transitionProps: { transition: 'pop', duration: 160 },
      },
      classNames: { title: 'rx-overlay-title', body: 'rx-overlay-body' },
    }),
    Drawer: Drawer.extend({
      defaultProps: {
        overlayProps: { backgroundOpacity: 0.35, blur: 2 },
      },
      classNames: { title: 'rx-overlay-title', body: 'rx-overlay-body' },
    }),
    Menu: Menu.extend({
      defaultProps: { radius: 'md', shadow: 'lg', transitionProps: { transition: 'pop-top-right', duration: 120 } },
      classNames: { dropdown: 'rx-popover' },
    }),
    Popover: Popover.extend({
      defaultProps: { radius: 'md', shadow: 'lg' },
      classNames: { dropdown: 'rx-popover' },
    }),
    Spoiler: Spoiler.extend({
      classNames: { control: 'rx-spoiler-control' },
    }),
    Tooltip: Tooltip.extend({
      defaultProps: { radius: 'sm', openDelay: 250, withArrow: true, arrowSize: 6 },
    }),
    Notification: Notification.extend({
      defaultProps: { radius: 'md', withBorder: true },
      classNames: { root: 'rx-notification' },
    }),
    NavLink: NavLink.extend({
      classNames: { root: 'rx-navlink', section: 'rx-navlink-section' },
    }),
    SegmentedControl: SegmentedControl.extend({
      defaultProps: { radius: 'md' },
    }),
    Tabs: Tabs.extend({
      defaultProps: { radius: 'md' },
    }),
    AppShell: AppShell.extend({
      classNames: { main: 'rx-main' },
    }),
  },
});

/**
 * Свои переменные поверх Mantine: холст страницы и поверхности.
 * Mantine красит карточки цветом `body`, поэтому холст — отдельной переменной.
 */
export const cssVariablesResolver: CSSVariablesResolver = (t) => ({
  variables: {
    '--rx-header-height': '60px',
    '--rx-navbar-width': '260px',
  },
  light: {
    '--rx-canvas': t.colors.gray[0],
    '--rx-surface': t.white,
    '--rx-surface-muted': t.colors.gray[0],
    '--rx-border': t.colors.gray[2],
    '--rx-border-strong': t.colors.gray[3],
    '--rx-text-subtle': t.colors.gray[6],
    // Меню и шапка — того же цвета, что холст: обвязка — один спокойный план, на нём белые блоки данных.
    '--rx-sidebar': t.colors.gray[0],
    '--mantine-color-default-border': t.colors.gray[3],
  },
  dark: {
    ...darkTints(t),
    '--mantine-color-body': t.colors.dark[7],
    '--rx-canvas': t.colors.dark[8],
    '--rx-surface': t.colors.dark[7],
    '--rx-surface-muted': t.colors.dark[6],
    '--rx-border': t.colors.dark[5],
    '--rx-border-strong': t.colors.dark[4],
    '--rx-text-subtle': t.colors.dark[2],
    '--rx-sidebar': t.colors.dark[8],
    '--mantine-color-default-border': t.colors.dark[4],
  },
});

/**
 * Тёмная тема: «светлые» варианты (light — бейджи, алерты, кнопки variant="light")
 * полупрозрачным тинтом, а не сплошным затемнённым цветом, как в Mantine 9 по
 * умолчанию — сплошной тёмно-красный алерт на ночном посту слепит и выглядит тяжело.
 */
function darkTints(t: Parameters<CSSVariablesResolver>[0]): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [name, shades] of Object.entries(t.colors)) {
    if (name === 'dark') continue;
    vars[`--mantine-color-${name}-light`] = alpha(shades[5], 0.16);
    vars[`--mantine-color-${name}-light-hover`] = alpha(shades[5], 0.24);
    vars[`--mantine-color-${name}-light-color`] = shades[2];
  }
  return vars;
}
