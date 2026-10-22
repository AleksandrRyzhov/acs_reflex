import { ActionIcon, Alert, Button, Checkbox, Group, Loader, Popover, ScrollArea, Stack, Text, Tooltip } from '@mantine/core';
import { useElementSize, useMediaQuery } from '@mantine/hooks';
import { UI_MESSAGES, type PhotoControlDevice } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { photoControlApi } from '../api/photo-control';
import { PermissionGate } from '../components/PermissionGate';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { STATE_COLORS } from '../components/devices/DeviceStatusBadge';
import { IconCamera, IconFaceId, IconMaximize, IconMinimize, IconSitemap } from '../components/icons';
import { PhotoControlWindow, type PhotoControlWindowProps, type WindowSettings } from '../components/photo-control/PhotoControlWindow';
import { layoutRects, toGeometry, windowHeightPx, type PixelRect } from '../components/photo-control/desk-geometry';
import { useDeskDrag } from '../components/photo-control/useDeskDrag';
import { usePhotoControlDoorAlarms } from '../components/photo-control/usePhotoControlDoorAlarms';
import {
  defaultWindow,
  usePhotoControlLayout,
  type PhotoControlWindowLayout,
} from '../components/photo-control/usePhotoControlLayout';
import { usePermission } from '../hooks/usePermission';
import { queryKeys } from '../lib/query-keys';

const T = UI_MESSAGES.photoControl;

/** Запас стола под нижним окном — есть куда оттащить окно вниз. */
const DESK_SPARE_PX = 160;

type FloatingRect = NonNullable<PhotoControlWindowProps['rect']>;

/**
 * Фотоконтроль: стол с окнами устройств. Окно тянется за заголовок куда
 * угодно, размер — за угол, окна прилипают к невидимой сетке; место, размер,
 * слой и настройки каждого окна (фото из базы, сколько держать проход) —
 * раскладка оператора (`usePhotoControlLayout`). Неподвинутые окна стоят
 * автоматической сеткой; «Разложить по сетке» возвращает к ней все. На
 * телефоне окна идут столбиком — двигать на узком экране некуда.
 */
function PhotoControlPage() {
  const devicesQuery = useQuery({ queryKey: queryKeys.photoControl.devices, queryFn: photoControlApi.devices });
  const { layout, setWindows } = usePhotoControlLayout();
  const personaLinks = usePermission('personas.view');
  // Шаг 198: окно двери с тревогой — в красной рамке; один запрос на страницу.
  const doorAlarms = usePhotoControlDoorAlarms();

  const devices = devicesQuery.data;
  const byId = useMemo(() => new Map((devices ?? []).map((device) => [device.id, device])), [devices]);
  // Не выбирали — все устройства по имени; удалённые из раскладки выпадают сами.
  const windows = useMemo(
    () => (layout.windows ?? (devices ?? []).map((device) => defaultWindow(device.id))).filter((window) => byId.has(window.id)),
    [layout.windows, devices, byId],
  );
  const windowsRef = useRef(windows);
  windowsRef.current = windows;

  const [maximized, setMaximized] = useState<string | null>(null);
  const maximizedId = maximized !== null && windows.some((window) => window.id === maximized) ? maximized : null;

  const { ref: deskRef, width: deskWidth } = useElementSize<HTMLDivElement>();
  const deskWidthRef = useRef(deskWidth);
  deskWidthRef.current = deskWidth;
  const narrow = useMediaQuery('(max-width: 48em)') ?? false;
  const floating = !narrow && maximizedId === null && deskWidth > 0;
  const rects = useMemo(() => (deskWidth > 0 ? layoutRects(windows, deskWidth) : new Map<string, PixelRect>()), [windows, deskWidth]);
  const rectsRef = useRef(rects);
  rectsRef.current = rects;

  // Колбэки стабильны (раскладка — через ref): иначе каждое изменение
  // перерисовывало бы все memo-окна.
  const changeSettings = useCallback(
    (id: string, patch: Partial<WindowSettings>) =>
      setWindows(windowsRef.current.map((window) => (window.id === id ? { ...window, ...patch } : window))),
    [setWindows],
  );
  const closeWindow = useCallback(
    (id: string) => setWindows(windowsRef.current.filter((window) => window.id !== id)),
    [setWindows],
  );
  const toggleMaximize = useCallback((id: string) => setMaximized((current) => (current === id ? null : id)), []);
  /** Окно, которого коснулись, — наверх: порядок раскладки и есть порядок слоёв. */
  const bringToFront = useCallback(
    (id: string) => {
      const current = windowsRef.current;
      if (current.at(-1)?.id === id) return;
      const touched = current.find((item) => item.id === id);
      if (touched) setWindows([...current.filter((item) => item.id !== id), touched]);
    },
    [setWindows],
  );
  /**
   * Новое место окна. Остальные неподвинутые окна закрепляются там, где
   * стоят: иначе автоматическая сетка перестроилась бы без сдвинутого окна и
   * они прыгнули бы.
   */
  const commitRect = useCallback(
    (id: string, rect: Pick<PixelRect, 'x' | 'y' | 'w'>) => {
      const width = deskWidthRef.current;
      setWindows(
        windowsRef.current.map((window) => {
          if (window.id === id) return { ...window, geometry: toGeometry(rect, width) };
          const placed = rectsRef.current.get(window.id);
          return window.geometry === null && placed ? { ...window, geometry: toGeometry(placed, width) } : window;
        }),
      );
    },
    [setWindows],
  );
  const { live, startMove, startResize, keyNudge } = useDeskDrag({ deskWidth, rects, commit: commitRect, bringToFront });

  const arrange = () => setWindows(windows.map((window) => ({ ...window, geometry: null })));
  const arranged = windows.every((window) => window.geometry === null);

  // Esc возвращает развёрнутое окно (в полноэкранном режиме Esc сначала забирает браузер).
  useEffect(() => {
    if (maximizedId === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMaximized(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [maximizedId]);

  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const fullscreen = useFullscreen(root);
  const [pickerOpened, setPickerOpened] = useState(false);

  // Места окон из раскладки. Объекты те же между рендерами, пока раскладка
  // не менялась, — memo-окна не перерисовываются, пока тянут соседнее.
  const floatingRects = useMemo(() => {
    const result = new Map<string, FloatingRect>();
    windows.forEach((window, z) => {
      const rect = rects.get(window.id);
      if (rect) result.set(window.id, { x: rect.x, y: rect.y, w: rect.w, z: z + 1 });
    });
    return result;
  }, [windows, rects]);

  const rectOf = (window: PhotoControlWindowLayout): FloatingRect | null => {
    if (!floating) return null;
    if (live?.id === window.id) return { ...live.rect, z: windows.length + 1 };
    return floatingRects.get(window.id) ?? null;
  };

  let deskHeight = 0;
  if (floating) {
    for (const window of windows) {
      const rect = rectOf(window);
      if (rect) deskHeight = Math.max(deskHeight, rect.y + windowHeightPx(rect.w, window.dbPhotos));
    }
    deskHeight += DESK_SPARE_PX;
  }

  // Порядок в DOM постоянный (слои задаёт z-index): перестановка узлов при
  // каждом касании окна перезапускала бы анимации.
  const domOrder = useMemo(() => [...windows].sort((a, b) => (a.id < b.id ? -1 : 1)), [windows]);
  const shownWindows = maximizedId !== null ? windows.filter((window) => window.id === maximizedId) : domOrder;
  const portal = { target: root ?? undefined };

  const changeShown = (ids: string[]) => {
    const kept = new Map(windows.map((window) => [window.id, window]));
    setWindows(ids.map((id) => kept.get(id) ?? defaultWindow(id)));
  };

  return (
    <div ref={setRoot} className="rx-pc-root">
      <Stack gap="md">
        <PageHeader
          title={T.title}
          description={fullscreen.active ? undefined : T.description}
          actions={
            <>
              <DevicePicker
                devices={devices ?? []}
                selected={windows.map((window) => window.id)}
                opened={pickerOpened}
                onOpenedChange={setPickerOpened}
                onChange={changeShown}
              />
              {!narrow && (
                <Tooltip label={T.arrangeHint} withArrow portalProps={portal}>
                  <Button variant="default" leftSection={<IconSitemap size={16} />} onClick={arrange} disabled={arranged}>
                    {T.arrange}
                  </Button>
                </Tooltip>
              )}
              {fullscreen.supported && (
                <Tooltip label={fullscreen.active ? T.exitFullscreen : T.fullscreen} withArrow portalProps={portal}>
                  <ActionIcon
                    variant="default"
                    size="lg"
                    onClick={fullscreen.toggle}
                    aria-label={fullscreen.active ? T.exitFullscreen : T.fullscreen}
                  >
                    {fullscreen.active ? <IconMinimize size={18} /> : <IconMaximize size={18} />}
                  </ActionIcon>
                </Tooltip>
              )}
            </>
          }
        />

        {devicesQuery.isPending && (
          <Group justify="center">
            <Loader />
          </Group>
        )}

        {devicesQuery.isError && (
          <Alert color="red" title={T.devicesLoadError}>
            <Button variant="default" size="xs" onClick={() => void devicesQuery.refetch()}>
              {UI_MESSAGES.common.retry}
            </Button>
          </Alert>
        )}

        {devices && devices.length === 0 && (
          <EmptyBlock icon={<IconCamera size={22} />} title={T.noDevices} description={T.noDevicesHint} />
        )}

        {devices && devices.length > 0 && windows.length === 0 && (
          <EmptyBlock
            icon={<IconCamera size={22} />}
            title={T.noWindows}
            description={T.noWindowsHint}
            action={
              <Button variant="default" onClick={() => setPickerOpened(true)}>
                {T.chooseDevices}
              </Button>
            }
          />
        )}

        {/* Стол есть всегда: его ширина нужна раньше первого окна. */}
        <div ref={deskRef} className="rx-pc-desk" data-floating={floating || undefined} style={floating ? { height: deskHeight } : undefined}>
          {shownWindows.map((window) => (
            <PhotoControlWindow
              key={window.id}
              device={byId.get(window.id)!}
              settings={window}
              rect={rectOf(window)}
              maximized={maximizedId === window.id}
              dragging={live?.id === window.id}
              personaLinks={personaLinks}
              portalTarget={root}
              onSettingsChange={changeSettings}
              onToggleMaximize={toggleMaximize}
              onClose={closeWindow}
              onMoveStart={startMove}
              onResizeStart={startResize}
              onNudge={keyNudge}
              onFocus={bringToFront}
              alarm={doorAlarms.byDevice.get(window.id) ?? null}
              onDismissAlarm={doorAlarms.dismiss}
            />
          ))}
        </div>
      </Stack>
    </div>
  );
}

/**
 * Какие устройства показывать — флажки в выпадающей панели. Отмеченные
 * встают в раскладку окном по умолчанию, снятые уходят из неё; остальные
 * окна остаются где стоят.
 */
function DevicePicker({
  devices,
  selected,
  opened,
  onOpenedChange,
  onChange,
}: {
  devices: readonly PhotoControlDevice[];
  selected: readonly string[];
  opened: boolean;
  onOpenedChange: (opened: boolean) => void;
  onChange: (windows: string[]) => void;
}) {
  const chosen = new Set(selected);
  const toggle = (id: string) => onChange(chosen.has(id) ? selected.filter((windowId) => windowId !== id) : [...selected, id]);
  const showAll = () => onChange([...selected, ...devices.map((device) => device.id).filter((id) => !chosen.has(id))]);

  return (
    // Без портала: в полноэкранном режиме видно только содержимое экрана, а портал — в body.
    <Popover opened={opened} onChange={onOpenedChange} position="bottom-end" width={300} shadow="lg" withArrow withinPortal={false}>
      <Popover.Target>
        <Button
          variant={selected.length > 0 ? 'default' : 'filled'}
          leftSection={<IconFaceId size={16} />}
          onClick={() => onOpenedChange(!opened)}
          disabled={devices.length === 0}
        >
          {T.devicesButton(selected.length)}
        </Button>
      </Popover.Target>
      <Popover.Dropdown p="sm">
        <Group justify="space-between" mb="xs" wrap="nowrap">
          <Text size="sm" fw={600}>
            {T.devicesTitle}
          </Text>
          <Group gap={4} wrap="nowrap">
            <Button size="compact-xs" variant="subtle" onClick={showAll}>
              {T.showAll}
            </Button>
            <Button size="compact-xs" variant="subtle" color="gray" onClick={() => onChange([])}>
              {T.hideAll}
            </Button>
          </Group>
        </Group>
        <ScrollArea.Autosize mah={320} type="auto">
          <Stack gap={8}>
            {devices.map((device) => (
              <Checkbox
                key={device.id}
                checked={chosen.has(device.id)}
                onChange={() => toggle(device.id)}
                label={
                  <Group gap={8} wrap="nowrap">
                    <span
                      className="rx-pc-dot"
                      style={{ background: `var(--mantine-color-${STATE_COLORS[device.state]}-6)` }}
                      title={UI_MESSAGES.devices.states[device.state]}
                    />
                    <Text size="sm" truncate>
                      {device.name}
                    </Text>
                  </Group>
                }
              />
            ))}
          </Stack>
        </ScrollArea.Autosize>
      </Popover.Dropdown>
    </Popover>
  );
}

/** Полноэкранный режим элемента — монитор поста без меню и шапки. */
function useFullscreen(element: HTMLElement | null) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const onChange = () => setActive(document.fullscreenElement !== null && document.fullscreenElement === element);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [element]);

  const toggle = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void element?.requestFullscreen();
  }, [element]);

  return { active, toggle, supported: typeof document !== 'undefined' && document.fullscreenEnabled };
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function PhotoControlRouteComponent() {
  return (
    <PermissionGate permission="photoControl.view" fallback={<NoAccess />}>
      <PhotoControlPage />
    </PermissionGate>
  );
}
