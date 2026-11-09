import { ActionIcon, Alert, Button, Checkbox, Group, Loader, Popover, ScrollArea, Stack, Text, Tooltip } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import { UI_MESSAGES, type PhotoControlDevice } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { photoControlApi } from '../api/photo-control';
import { PermissionGate } from '../components/PermissionGate';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { STATE_COLORS } from '../components/devices/DeviceStatusBadge';
import { IconCamera, IconFaceId, IconMaximize, IconMinimize, IconSitemap } from '../components/icons';
import { PhotoControlWindow, type WindowSettings } from '../components/photo-control/PhotoControlWindow';
import {
  DESK_GAP_PX,
  MIN_FLOATING_DESK_PX,
  columnPitch,
  contentBottom,
  flowRects,
  placeWindows,
  sortReadingOrder,
  type PixelRect,
  type PlacedWindow,
} from '../components/photo-control/desk-geometry';
import { useDeskDrag } from '../components/photo-control/useDeskDrag';
import { usePhotoControlDoorAlarms } from '../components/photo-control/usePhotoControlDoorAlarms';
import { defaultWindow, usePhotoControlLayout } from '../components/photo-control/usePhotoControlLayout';
import { usePermission } from '../hooks/usePermission';
import { queryKeys } from '../lib/query-keys';

const T = UI_MESSAGES.photoControl;

const NO_RECTS: ReadonlyMap<string, PixelRect> = new Map();

/**
 * Фотоконтроль: стол с окнами устройств. Окна стоят по сетке из 24 колонок
 * и не перекрываются (`desk-geometry.ts`): тянутся за заголовок, размер — за
 * угол, брошенное на другое окно меняется с ним местами. Пока тянут, видны
 * колонки и место, куда окно встанет. Колонки, порядок и настройки каждого
 * окна (фото из базы, сколько держать проход) — раскладка оператора
 * (`usePhotoControlLayout`). «Разложить по сетке» возвращает ровную сетку. На
 * узком экране окна идут столбиком — двигать там некуда.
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
  // Стол уже минимума — столбик; ширина стола, а не экрана: у стола ещё есть меню слева.
  const stacked = deskWidth > 0 && deskWidth < MIN_FLOATING_DESK_PX;
  const floating = !stacked && maximizedId === null && deskWidth > 0;
  const placed = useMemo(() => placeWindows(windows), [windows]);
  const rects = useMemo(() => (deskWidth > 0 ? flowRects(placed, deskWidth) : NO_RECTS), [placed, deskWidth]);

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
  /** Раскладка после перетаскивания: все окна получают свои колонки, порядок — порядок чтения. */
  const commitItems = useCallback(
    (items: readonly PlacedWindow[]) => {
      const current = new Map(windowsRef.current.map((window) => [window.id, window]));
      setWindows(
        sortReadingOrder(items, deskWidthRef.current).flatMap((item) => {
          const window = current.get(item.id);
          return window ? [{ ...window, cell: { x: item.x, w: item.w } }] : [];
        }),
      );
    },
    [setWindows],
  );
  const { drag, animating, startMove, startResize, keyNudge } = useDeskDrag({ deskWidth, items: placed, rects, commit: commitItems });

  /** Ровная сетка в порядке списка устройств, как при первом открытии. */
  const arrange = () => {
    const order = new Map((devices ?? []).map((device, index) => [device.id, index]));
    setWindows([...windows].sort((a, b) => order.get(a.id)! - order.get(b.id)!).map((window) => ({ ...window, cell: null })));
  };
  const arranged = windows.every((window) => window.cell === null);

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

  // Пока тянут, соседи стоят там, куда их сдвинет бросок. Те же объекты, пока
  // числа не менялись, — memo-окна не перерисовываются без причины.
  const shownRects = useMemo(() => (drag && deskWidth > 0 ? flowRects(drag.items, deskWidth) : rects), [drag, deskWidth, rects]);
  const stableRects = useRef<ReadonlyMap<string, PixelRect>>(NO_RECTS);
  const windowRects = useMemo(() => {
    const result = new Map<string, PixelRect>();
    for (const [id, rect] of shownRects) {
      const previous = stableRects.current.get(id);
      const same = previous && previous.x === rect.x && previous.y === rect.y && previous.w === rect.w && previous.h === rect.h;
      result.set(id, same ? previous : rect);
    }
    stableRects.current = result;
    return result;
  }, [shownRects]);

  /** Перетаскиваемое окно стоит на своём исходном месте: к курсору его сдвигает `useDeskDrag`. */
  const rectOf = (id: string): PixelRect | null => {
    if (!floating) return null;
    return (drag?.mode === 'move' && drag.id === id ? rects.get(id) : windowRects.get(id)) ?? null;
  };
  const slot = floating && drag?.mode === 'move' ? (windowRects.get(drag.id) ?? null) : null;

  let deskHeight = 0;
  if (floating) {
    deskHeight = contentBottom(windowRects);
    // Пока тянут, под нижним окном есть куда бросить ещё одно.
    if (drag) deskHeight = Math.max(deskHeight, contentBottom(rects)) + (rects.get(drag.id)?.h ?? 0) + DESK_GAP_PX;
  }
  const deskStyle = floating
    ? ({
        height: deskHeight,
        '--rx-pc-column': `${columnPitch(deskWidth) - DESK_GAP_PX}px`,
        '--rx-pc-pitch': `${columnPitch(deskWidth)}px`,
      } as CSSProperties)
    : undefined;

  // На столе порядок в DOM постоянный: перестановка узлов сбивала бы фокус и
  // анимации. В столбике порядок DOM и есть порядок на экране.
  const domOrder = useMemo(
    () => (floating ? [...windows].sort((a, b) => (a.id < b.id ? -1 : 1)) : windows),
    [windows, floating],
  );
  const shownWindows = maximizedId !== null ? windows.filter((window) => window.id === maximizedId) : domOrder;
  const portal = useMemo(() => ({ target: root ?? undefined }), [root]);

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
              {!stacked && (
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
        <div
          ref={deskRef}
          className="rx-pc-desk"
          data-floating={floating || undefined}
          data-dragging={(floating && drag !== null) || undefined}
          data-animating={(floating && animating) || undefined}
          style={deskStyle}
        >
          {slot && <div className="rx-pc-slot" style={{ '--rx-pc-x': `${slot.x}px`, '--rx-pc-y': `${slot.y}px`, width: slot.w, height: slot.h } as CSSProperties} />}
          {shownWindows.map((window) => (
            <PhotoControlWindow
              key={window.id}
              device={byId.get(window.id)!}
              settings={window}
              rect={rectOf(window.id)}
              maximized={maximizedId === window.id}
              dragging={drag?.id === window.id}
              personaLinks={personaLinks}
              portalTarget={root}
              onSettingsChange={changeSettings}
              onToggleMaximize={toggleMaximize}
              onClose={closeWindow}
              onMoveStart={startMove}
              onResizeStart={startResize}
              onNudge={keyNudge}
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
