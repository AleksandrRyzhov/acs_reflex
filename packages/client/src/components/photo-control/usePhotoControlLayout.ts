import { useLocalStorage } from '@mantine/hooks';
import { useCallback, useMemo } from 'react';
import { useCurrentUser } from '../../hooks/useCurrentUser';
import { DESK_COLUMNS, clampCell, type WindowCell } from './desk-geometry';

const KEY_PREFIX = 'reflex.photoControl.v3.';
const LEGACY_KEY_PREFIX = 'reflex.photoControl.v2.';

/** Готовые варианты: сколько секунд окно показывает проход, прежде чем вернуться в ожидание. */
export const PHOTO_CONTROL_HOLD_SECONDS: readonly number[] = [10, 15, 20, 30, 60];
/** Секунды показа — любое целое больше нуля; `null` — до следующего прохода. */
export type PhotoControlHold = number | null;

/** Окно на столе: где стоит и как показывает. */
export interface PhotoControlWindowLayout {
  id: string;
  /** Колонки стола (`desk-geometry.ts`); `null` — окно ещё не двигали, его место выбирает автоматическая сетка. */
  cell: WindowCell | null;
  dbPhotos: boolean;
  holdSeconds: PhotoControlHold;
}

/** Раскладка экрана фотоконтроля — у каждого оператора своя. */
export interface PhotoControlLayout {
  /**
   * Окна; порядок — порядок укладки на столе. `null` — оператор ещё не
   * выбирал: все устройства по имени, с настройками по умолчанию.
   */
  windows: PhotoControlWindowLayout[] | null;
}

export const DEFAULT_WINDOW_SETTINGS = { dbPhotos: true, holdSeconds: 20 } as const satisfies Pick<
  PhotoControlWindowLayout,
  'dbPhotos' | 'holdSeconds'
>;

export function defaultWindow(id: string): PhotoControlWindowLayout {
  return { id, cell: null, ...DEFAULT_WINDOW_SETTINGS };
}

const DEFAULT_LAYOUT: PhotoControlLayout = { windows: null };

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function parseHold(value: unknown): PhotoControlHold {
  if (value === null) return null;
  return isNumber(value) && Number.isInteger(value) && value > 0 ? value : DEFAULT_WINDOW_SETTINGS.holdSeconds;
}

/** Испорченное окно выпадает или получает значения по умолчанию по полям: страница не должна падать. */
function parseWindow(value: unknown): PhotoControlWindowLayout | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== 'string') return null;
  const c = raw.cell as Record<string, unknown> | null | undefined;
  return {
    id: raw.id,
    cell: c && isNumber(c.x) && isNumber(c.w) ? clampCell({ x: c.x, w: c.w }) : null,
    dbPhotos: typeof raw.dbPhotos === 'boolean' ? raw.dbPhotos : DEFAULT_WINDOW_SETTINGS.dbPhotos,
    holdSeconds: parseHold(raw.holdSeconds),
  };
}

function parseLayout(value: string | undefined): PhotoControlLayout {
  if (value === undefined) return DEFAULT_LAYOUT;
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_LAYOUT;
    const windows = (parsed as Record<string, unknown>).windows;
    if (!Array.isArray(windows)) return DEFAULT_LAYOUT;
    return { windows: windows.map(parseWindow).filter((window) => window !== null) };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

/**
 * Раскладка `v2` хранила место окна долями ширины и порядок наложения. Окна и
 * их настройки оператора переходят как есть, а доли — в колонки; порядок
 * укладки — сверху вниз, слева направо.
 */
export function convertLayoutV2(value: string): PhotoControlLayout | null {
  try {
    const parsed = JSON.parse(value) as { windows?: unknown };
    if (!Array.isArray(parsed.windows)) return null;
    type V2Window = Record<string, unknown> & { geometry?: { x: unknown; y: unknown; w: unknown } | null };
    const position = ({ geometry }: V2Window) => (geometry && isNumber(geometry.y) && isNumber(geometry.x) ? [geometry.y, geometry.x] as const : [Infinity, 0] as const);
    const windows = ([...parsed.windows] as V2Window[])
      .sort((a, b) => position(a)[0] - position(b)[0] || position(a)[1] - position(b)[1])
      .map((window) => {
        const g = window.geometry;
        const cell = g && isNumber(g.x) && isNumber(g.w) ? { x: g.x * DESK_COLUMNS, w: g.w * DESK_COLUMNS } : null;
        return parseWindow({ ...window, cell });
      })
      .filter((window) => window !== null);
    return { windows };
  } catch {
    return null;
  }
}

/** Один раз на оператора: до первого чтения раскладки `v3`. Хранилище может быть недоступно — тогда просто сетка. */
function migrateLayoutV2(userId: string): void {
  try {
    const legacyKey = `${LEGACY_KEY_PREFIX}${userId}`;
    const legacy = localStorage.getItem(legacyKey);
    if (legacy === null) return;
    const key = `${KEY_PREFIX}${userId}`;
    const converted = localStorage.getItem(key) === null ? convertLayoutV2(legacy) : null;
    if (converted) localStorage.setItem(key, JSON.stringify(converted));
    localStorage.removeItem(legacyKey);
  } catch {
    // Приватный режим, запрет на хранилище: раскладка живёт до перезагрузки.
  }
}

/**
 * Раскладка в `localStorage`, а не в БД: настройка личная, а каждая запись в
 * БД — запись на SD-карту (как видимость колонок, `useColumnVisibility`).
 * Ключ с id пользователя — на общем компьютере поста у каждого своя.
 * `v3` — колонки стола; `v2` (доли ширины) переносится, `v1` не читается.
 */
export function usePhotoControlLayout() {
  const { data: user } = useCurrentUser();
  const userId = user?.id ?? 'anonymous';
  useMemo(() => migrateLayoutV2(userId), [userId]);
  const [layout, setLayout] = useLocalStorage<PhotoControlLayout>({
    key: `${KEY_PREFIX}${userId}`,
    defaultValue: DEFAULT_LAYOUT,
    getInitialValueInEffect: false,
    serialize: (value) => JSON.stringify(value),
    deserialize: parseLayout,
  });

  // Значением, а не функцией: функцию-обновитель хук исполняет при рендере, и запись в хранилище уходит позже клика.
  const setWindows = useCallback((windows: PhotoControlWindowLayout[]) => setLayout({ windows }), [setLayout]);

  return useMemo(() => ({ layout, setWindows }), [layout, setWindows]);
}
