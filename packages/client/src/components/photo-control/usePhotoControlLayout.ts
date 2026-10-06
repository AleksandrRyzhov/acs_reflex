import { useLocalStorage } from '@mantine/hooks';
import { useCallback, useMemo } from 'react';
import { useCurrentUser } from '../../hooks/useCurrentUser';

/** Сколько секунд окно показывает проход, прежде чем вернуться в ожидание. */
export const PHOTO_CONTROL_HOLD_SECONDS = [10, 15, 20, 30, 60] as const;
export type PhotoControlHold = (typeof PHOTO_CONTROL_HOLD_SECONDS)[number];

/**
 * Место окна на столе — в долях ширины стола, и `y` тоже: при другой ширине
 * экрана (монитор поста, ноутбук) раскладка та же, только крупнее или мельче.
 */
export interface WindowGeometry {
  x: number;
  y: number;
  w: number;
}

/** Окно на столе: где стоит и как показывает. */
export interface PhotoControlWindowLayout {
  id: string;
  /** `null` — окно ещё не двигали: стоит в своей клетке автоматической сетки. */
  geometry: WindowGeometry | null;
  dbPhotos: boolean;
  holdSeconds: PhotoControlHold;
}

/** Раскладка экрана фотоконтроля — у каждого оператора своя. */
export interface PhotoControlLayout {
  /**
   * Окна; порядок — порядок наложения (последнее — сверху). `null` — оператор
   * ещё не выбирал: все устройства по имени, с настройками по умолчанию.
   */
  windows: PhotoControlWindowLayout[] | null;
}

export const DEFAULT_WINDOW_SETTINGS = { dbPhotos: true, holdSeconds: 20 } as const satisfies Pick<
  PhotoControlWindowLayout,
  'dbPhotos' | 'holdSeconds'
>;

export function defaultWindow(id: string): PhotoControlWindowLayout {
  return { id, geometry: null, ...DEFAULT_WINDOW_SETTINGS };
}

const DEFAULT_LAYOUT: PhotoControlLayout = { windows: null };

const isFraction = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;

/** Испорченное окно выпадает или получает значения по умолчанию по полям: страница не должна падать. */
function parseWindow(value: unknown): PhotoControlWindowLayout | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== 'string') return null;
  const g = raw.geometry as Record<string, unknown> | null | undefined;
  const geometry =
    g && isFraction(g.x, 1) && isFraction(g.y, 100) && isFraction(g.w, 1) && g.w > 0 ? { x: g.x, y: g.y, w: g.w } : null;
  return {
    id: raw.id,
    geometry,
    dbPhotos: typeof raw.dbPhotos === 'boolean' ? raw.dbPhotos : DEFAULT_WINDOW_SETTINGS.dbPhotos,
    holdSeconds: (PHOTO_CONTROL_HOLD_SECONDS as readonly unknown[]).includes(raw.holdSeconds)
      ? (raw.holdSeconds as PhotoControlHold)
      : DEFAULT_WINDOW_SETTINGS.holdSeconds,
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
 * Раскладка в `localStorage`, а не в БД: настройка личная, а каждая запись в
 * БД — запись на SD-карту (как видимость колонок, `useColumnVisibility`).
 * Ключ с id пользователя — на общем компьютере поста у каждого своя.
 * `v2` — окна со своим местом и настройками; раскладка `v1` (сетка) не читается.
 */
export function usePhotoControlLayout() {
  const { data: user } = useCurrentUser();
  const [layout, setLayout] = useLocalStorage<PhotoControlLayout>({
    key: `reflex.photoControl.v2.${user?.id ?? 'anonymous'}`,
    defaultValue: DEFAULT_LAYOUT,
    getInitialValueInEffect: false,
    serialize: (value) => JSON.stringify(value),
    deserialize: parseLayout,
  });

  const setWindows = useCallback(
    (windows: PhotoControlWindowLayout[]) => setLayout((prev) => (prev.windows === windows ? prev : { ...prev, windows })),
    [setLayout],
  );

  return useMemo(() => ({ layout, setWindows }), [layout, setWindows]);
}
