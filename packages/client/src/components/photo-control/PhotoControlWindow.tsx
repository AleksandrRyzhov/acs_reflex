import { ActionIcon, Anchor, Badge, Button, Group, Loader, NumberInput, Popover, SegmentedControl, Stack, Switch, Text, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type PhotoControlDevice, type PhotoControlDoorAlarm, type PhotoControlPassage } from '@reflex/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { devicesApi } from '../../api/devices';
import { photoControlApi } from '../../api/photo-control';
import { usePermission } from '../../hooks/usePermission';
import { notify } from '../../lib/notify';
import { usePageVisible } from '../../hooks/useNearViewport';
import { formatEventTime } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { STATE_COLORS } from '../devices/DeviceStatusBadge';
import { MovementBadge, recordedMovement } from '../territories/MovementBadge';
import {
  IconAlertTriangle,
  IconArrowsDiagonal,
  IconArrowsDiagonalMinimize,
  IconCamera,
  IconDoor,
  IconGripVertical,
  IconPhotoOff,
  IconSettings,
  IconUser,
  IconX,
} from '../icons';
import type { PixelRect } from './desk-geometry';
import { DEFAULT_WINDOW_SETTINGS, PHOTO_CONTROL_HOLD_SECONDS, type PhotoControlWindowLayout } from './usePhotoControlLayout';

const T = UI_MESSAGES.photoControl;

/** Сколько держится подсветка окна после нового прохода — как у анимации `rx-pc-fresh`. */
const FRESH_MS = 1_800;
/** Шире — фото из базы в полном размере, а не превью 256 px. */
const LARGE_WINDOW_PX = 600;

/** Значение сегмента «Своё» в выборе времени показа. */
const CUSTOM_HOLD = 'custom';
const HOLD_OPTIONS = [
  ...PHOTO_CONTROL_HOLD_SECONDS.map((seconds) => ({ value: String(seconds), label: T.holdOption(seconds) })),
  { value: CUSTOM_HOLD, label: T.holdCustom },
];
/** Единицы своего значения; `value` — секунд в единице. */
const HOLD_UNITS = [
  { value: '1', label: T.holdUnitSeconds },
  { value: '60', label: T.holdUnitMinutes },
  { value: '3600', label: T.holdUnitHours },
];
const HOLD_MAX_AMOUNT = 9999;
/** Дольше `setTimeout` не умеет (~24,8 суток): большее значение срабатывает сразу. */
const MAX_TIMER_MS = 2_147_483_647;

export type WindowSettings = Pick<PhotoControlWindowLayout, 'dbPhotos' | 'holdSeconds'>;

export interface PhotoControlWindowProps {
  device: PhotoControlDevice;
  settings: WindowSettings;
  /**
   * Место на столе в пикселях; `null` — окно в общем потоке (узкий экран или
   * развёрнутое окно): двигать там некуда.
   */
  rect: PixelRect | null;
  maximized: boolean;
  dragging: boolean;
  personaLinks: boolean;
  /** Куда открываются подсказки и настройки: в полноэкранном режиме виден только экран, не body. */
  portalTarget: HTMLElement | null;
  onSettingsChange: (id: string, patch: Partial<WindowSettings>) => void;
  onToggleMaximize: (id: string) => void;
  onClose: (id: string) => void;
  onMoveStart: (id: string, event: ReactPointerEvent<HTMLElement>) => void;
  onResizeStart: (id: string, event: ReactPointerEvent<HTMLElement>) => void;
  onNudge: (id: string, event: KeyboardEvent<HTMLElement>) => void;
  /** Свежая тревога двери (шаг 198): красная рамка и полоса с названием; `null` — нет. */
  alarm: PhotoControlDoorAlarm | null;
  onDismissAlarm: (key: string) => void;
}

/**
 * Окно устройства: последний проход (кадр и, если включено, фото из базы
 * рядом, кто и когда) держится заданное окну время, потом окно возвращается
 * в ожидание; в режиме «до следующего прохода» держится, пока кто-нибудь не
 * пройдёт снова. Истории нет — она в журнале; кадры прошлых проходов не
 * загружаются вовсе. Настройки — свои у каждого окна (шестерёнка в заголовке).
 *
 * Своё окно — свой запрос: сигнал `photoControl.passage` называет устройство,
 * и перечитывается только это окно (invalidation-map.ts). `memo` — проход на
 * одной двери и перетаскивание другого окна этот не перерисовывают. В
 * свёрнутой вкладке запрос выключен: сигналы только помечают данные
 * устаревшими, перечитывание — при возврате на вкладку.
 */
export const PhotoControlWindow = memo(function PhotoControlWindow({
  device,
  settings,
  rect,
  maximized,
  dragging,
  personaLinks,
  portalTarget,
  onSettingsChange,
  onToggleMaximize,
  onClose,
  onMoveStart,
  onResizeStart,
  onNudge,
  alarm,
  onDismissAlarm,
}: PhotoControlWindowProps) {
  const { dbPhotos } = settings;
  const holdMs = settings.holdSeconds === null ? null : settings.holdSeconds * 1000;
  const large = rect === null ? true : rect.w >= LARGE_WINDOW_PX;
  const portal = useMemo(() => ({ target: portalTarget ?? undefined }), [portalTarget]);

  const visible = usePageVisible();
  const query = useQuery({
    queryKey: queryKeys.photoControl.latest(device.id),
    queryFn: () => photoControlApi.latest(device.id),
    enabled: visible,
  });
  const passage = query.data?.passage ?? null;

  // Время показа — от приёма прохода сервером, пересчитанное на часы браузера
  // через момент ответа: часы сервера и браузера могут расходиться.
  const expiresAt = !passage ? 0 : holdMs === null ? Number.POSITIVE_INFINITY : query.dataUpdatedAt - passage.receivedAgoMs + holdMs;
  const active = useBefore(expiresAt);
  const shown = active ? passage : null;
  const fresh = useFreshFlash(shown?.id ?? null, query.isSuccess);

  // Сдвиг за курсором (`--rx-pc-dx/dy`) пишет useDeskDrag напрямую: React эти свойства не трогает.
  const style =
    rect === null
      ? undefined
      : ({ '--rx-pc-x': `${rect.x}px`, '--rx-pc-y': `${rect.y}px`, width: rect.w, height: rect.h } as CSSProperties);

  return (
    <section
      className="rx-pc-window"
      data-floating={rect !== null || undefined}
      data-result={shown?.category}
      data-fresh={fresh || undefined}
      data-dragging={dragging || undefined}
      data-alarm={alarm !== null || undefined}
      style={style}
      aria-label={device.name}
    >
      <header className="rx-pc-head" onPointerDown={rect === null ? undefined : (event) => onMoveStart(device.id, event)}>
        {rect !== null && (
          <Tooltip label={T.move} openDelay={500} withArrow multiline maw={280} portalProps={portal}>
            <span
              className="rx-pc-grip"
              role="button"
              tabIndex={0}
              aria-label={T.move}
              onKeyDown={(event) => onNudge(device.id, event)}
            >
              <IconGripVertical size={16} />
            </span>
          </Tooltip>
        )}
        <Tooltip label={UI_MESSAGES.devices.states[device.state]} withArrow portalProps={portal}>
          <span className="rx-pc-dot" style={{ background: `var(--mantine-color-${STATE_COLORS[device.state]}-6)` }} />
        </Tooltip>
        <span className="rx-pc-name" title={device.name}>
          {device.name}
        </span>
        <OpenDoorButton device={device} portal={portal} />
        <WindowSettingsButton
          settings={settings}
          portal={portal}
          onChange={(patch) => onSettingsChange(device.id, patch)}
        />
        <ActionIcon
          variant="subtle"
          color="gray"
          onClick={() => onToggleMaximize(device.id)}
          aria-label={maximized ? T.restore : T.maximize}
          title={maximized ? T.restore : T.maximize}
        >
          {maximized ? <IconArrowsDiagonalMinimize size={16} /> : <IconArrowsDiagonal size={16} />}
        </ActionIcon>
        <ActionIcon variant="subtle" color="gray" onClick={() => onClose(device.id)} aria-label={T.close} title={T.close}>
          <IconX size={16} />
        </ActionIcon>
      </header>


      <div className="rx-pc-stage" data-with-db={dbPhotos || undefined}>
        <figure className="rx-pc-pane" data-kind="frame">
          {shown?.photoUrl ? (
            <img src={shown.photoUrl} alt={T.frame} decoding="async" />
          ) : (
            <div className="rx-pc-placeholder">
              {query.isPending ? (
                <Loader size="sm" />
              ) : shown ? (
                <>
                  <IconPhotoOff size={26} />
                  <span>{T.noFrame}</span>
                  {noFrameReason(device) && <span>{noFrameReason(device)}</span>}
                </>
              ) : query.isError ? (
                <>
                  <IconCamera size={26} />
                  <span>{T.loadError}</span>
                  <Button size="compact-xs" variant="default" onClick={() => void query.refetch()}>
                    {UI_MESSAGES.common.retry}
                  </Button>
                </>
              ) : (
                <>
                  <IconCamera size={26} />
                  <span>{T.waiting}</span>
                </>
              )}
            </div>
          )}
          {dbPhotos && shown?.photoUrl && <figcaption className="rx-pc-pane-label">{T.frame}</figcaption>}
        </figure>

        {dbPhotos && (
          <figure className="rx-pc-pane" data-kind="db">
            {shown?.personaPhotoUrl ? (
              <img src={personaPhotoSrc(shown.personaPhotoUrl, large)} alt={T.dbPhoto} decoding="async" />
            ) : (
              <div className="rx-pc-placeholder">
                <IconUser size={26} />
                {shown && <span>{T.noDbPhoto}</span>}
              </div>
            )}
            {shown?.personaPhotoUrl && <figcaption className="rx-pc-pane-label">{T.dbPhoto}</figcaption>}
          </figure>
        )}

        {shown && (
          <>
            <div className="rx-pc-overlay">
              <Badge variant="filled" color={shown.category === 'denied' ? 'red' : 'green'} size="md">
                {shown.category === 'denied' ? T.denied : T.granted}
              </Badge>
            </div>
            {/*
              Сколько ещё показывается проход — анимация CSS, без перерисовок React.
              Отрицательная задержка — уже прошедшая часть: при перечитывании полоса не откатывается.
            */}
            {holdMs !== null && (
              <span
                key={`${shown.id}:${expiresAt}`}
                className="rx-pc-timer"
                style={{ animationDuration: `${holdMs}ms`, animationDelay: `${expiresAt - holdMs - Date.now()}ms` }}
              />
            )}
          </>
        )}

        {alarm && (
          <div className="rx-pc-alarm" role="alert">
            <IconAlertTriangle size={16} />
            <span className="rx-pc-alarm-text">{T.alarmLabel(alarm.title, formatEventTime(alarm.occurredAt))}</span>
            <Tooltip label={T.dismissAlarm} withArrow portalProps={portal}>
              <ActionIcon
                variant="transparent"
                c="white"
                size="sm"
                onClick={() => onDismissAlarm(alarm.key)}
                aria-label={T.dismissAlarm}
              >
                <IconX size={14} />
              </ActionIcon>
            </Tooltip>
          </div>
        )}
      </div>

      <div className="rx-pc-info">
        {shown ? (
          <PassageInfo passage={shown} personaLinks={personaLinks} />
        ) : (
          <>
            <Text size="md" fw={600} c="dimmed">
              {T.waiting}
            </Text>
            <div className="rx-pc-movement" />
            <Text size="xs" c="dimmed">
              {passage ? T.lastPassage(formatEventTime(passage.occurredAt)) : UI_MESSAGES.common.emptyValue}
            </Text>
            <Text size="sm">{' '}</Text>
          </>
        )}
      </div>
      {rect !== null && (
        <span
          className="rx-pc-resize"
          role="presentation"
          title={T.resize}
          onPointerDown={(event) => onResizeStart(device.id, event)}
        />
      )}
    </section>
  );
});

function PassageInfo({ passage, personaLinks }: { passage: PhotoControlPassage; personaLinks: boolean }) {
  const personaId = passage.personaId;
  const name =
    personaId !== null && passage.personaName !== null ? (
      personaLinks ? (
        <Anchor
          fw={600}
          size="md"
          renderRoot={(props) => <Link {...props} to="/personas/$personaId" params={{ personaId }} />}
          title={passage.personaName}
        >
          {passage.personaName}
        </Anchor>
      ) : (
        <Text span fw={600} size="md" title={passage.personaName}>
          {passage.personaName}
        </Text>
      )
    ) : (
      <Text span fw={600} size="md">
        {passage.deviceUserName ?? (passage.employeeNo ? T.employeeNo(passage.employeeNo) : T.unknownPerson)}
        {(passage.deviceUserName || passage.employeeNo) && (
          <Text span size="xs" c="dimmed" fw={400}>
            {' '}
            ({T.unknownPerson})
          </Text>
        )}
      </Text>
    );

  const secondary = [passage.departmentName, passage.cardNo ? T.card(passage.cardNo) : null].filter(Boolean).join(' · ');

  return (
    <>
      <div>
        {name}
        {passage.personaDeleted && (
          <Badge size="xs" color="gray" ml={6}>
            {T.personaDeleted}
          </Badge>
        )}
      </div>
      <div className="rx-pc-movement">
        {passage.movement && (
          <MovementBadge
            movement={recordedMovement(passage.movement)}
            size="sm"
            color={passage.category === 'denied' ? 'gray' : undefined}
          />
        )}
      </div>
      <Text size="xs" c="dimmed">
        {secondary || UI_MESSAGES.common.emptyValue}
      </Text>
      <Text size="sm" c={passage.category === 'denied' ? 'red' : undefined} title={passage.title}>
        {formatEventTime(passage.occurredAt)} · {passage.title}
      </Text>
    </>
  );
}

/** Превью 256 px вместо оригинала — в маленьком окне оригинал (до 5 МБ) был бы лишним трафиком. */
function personaPhotoSrc(url: string, large: boolean): string {
  return large ? url : `${url}&variant=thumb`;
}

/** Почему кадров нет, если это видно по настройке устройства (ADR-0017). */
function noFrameReason(device: PhotoControlDevice): string | null {
  if (device.passagePhotos === false) return T.noFrameOff;
  if (device.passagePhotos === null) return T.noFrameUnmanaged;
  return null;
}

/** Не наступил ли ещё момент `deadline` (мс по часам браузера): один таймер на окно, без тиканья. */
function useBefore(deadline: number): boolean {
  const [tick, setTick] = useState(0);
  const before = deadline > Date.now();
  useEffect(() => {
    const remaining = deadline - Date.now();
    if (remaining <= 0 || remaining === Number.POSITIVE_INFINITY) return;
    // Срок длиннее одного таймера дослуживается следующим: `tick` в зависимостях заводит его заново.
    const timer = setTimeout(() => setTick((value) => value + 1), Math.min(remaining + 50, MAX_TIMER_MS));
    return () => clearTimeout(timer);
  }, [deadline, tick]);
  return before;
}

/** Подсветка окна, когда показанный проход сменился — не при первой загрузке. */
function useFreshFlash(shownId: string | null, loaded: boolean): boolean {
  const previous = useRef<string | null | undefined>(undefined);
  const [fresh, setFresh] = useState(false);

  useEffect(() => {
    if (!loaded) return;
    const before = previous.current;
    previous.current = shownId;
    if (before === undefined || shownId === null || before === shownId) return;
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), FRESH_MS);
    return () => clearTimeout(timer);
  }, [shownId, loaded]);

  return fresh;
}

/**
 * «Открыть дверь» прямо из окна (аудит 2026-10): охранник видит лицо и решает
 * сразу, не уходя на пульт. Разовое открытие — без подтверждения, как на
 * пульте; удержание двери — только на пульте. Под `devices.control`, на связи.
 */
function OpenDoorButton({ device, portal }: { device: PhotoControlDevice; portal: { target: HTMLElement | undefined } }) {
  const allowed = usePermission('devices.control');
  const open = useMutation({
    mutationFn: () => devicesApi.controlDoor(device.id, 'open'),
    onSuccess: () => notify.success(UI_MESSAGES.devices.doorCommandDone.open),
  });
  if (!allowed || device.state !== 'online') return null;
  return (
    <Tooltip label={UI_MESSAGES.devices.doorCommands.open} withArrow portalProps={portal}>
      <ActionIcon
        variant="subtle"
        color="gray"
        loading={open.isPending}
        onClick={() => open.mutate()}
        aria-label={UI_MESSAGES.devices.doorCommands.open}
      >
        <IconDoor size={16} />
      </ActionIcon>
    </Tooltip>
  );
}

/** Настройки окна: фото из базы и сколько держать проход — у каждого окна свои. */
function WindowSettingsButton({
  settings,
  portal,
  onChange,
}: {
  settings: WindowSettings;
  portal: { target: HTMLElement | undefined };
  onChange: (patch: Partial<WindowSettings>) => void;
}) {
  return (
    <Popover position="bottom-end" width={340} shadow="lg" withArrow portalProps={portal}>
      <Popover.Target>
        <ActionIcon variant="subtle" color="gray" aria-label={T.windowSettings} title={T.windowSettings}>
          <IconSettings size={16} />
        </ActionIcon>
      </Popover.Target>
      {/* События из портала всплывают в заголовок окна: без `data-no-drag` панель тащила бы окно. */}
      <Popover.Dropdown p="sm" data-no-drag>
        <Stack gap="md">
          <Text size="sm" fw={600}>
            {T.windowSettings}
          </Text>
          <Switch
            label={T.dbPhotos}
            description={T.dbPhotosHint}
            checked={settings.dbPhotos}
            onChange={(event) => onChange({ dbPhotos: event.currentTarget.checked })}
          />
          <Stack gap="xs">
            <Text size="sm">{T.holdLabel}</Text>
            <Switch
              label={T.holdUntilNext}
              description={T.holdUntilNextHint}
              checked={settings.holdSeconds === null}
              onChange={(event) =>
                onChange({ holdSeconds: event.currentTarget.checked ? null : DEFAULT_WINDOW_SETTINGS.holdSeconds })
              }
            />
            {settings.holdSeconds !== null && (
              <HoldDuration holdSeconds={settings.holdSeconds} onChange={(holdSeconds) => onChange({ holdSeconds })} />
            )}
          </Stack>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

/** Срок показа: готовый вариант или «Своё». Значение не из готовых открывается сразу как своё. */
function HoldDuration({ holdSeconds, onChange }: { holdSeconds: number; onChange: (seconds: number) => void }) {
  const [custom, setCustom] = useState(!PHOTO_CONTROL_HOLD_SECONDS.includes(holdSeconds));
  return (
    <>
      <SegmentedControl
        fullWidth
        size="xs"
        aria-label={T.holdLabel}
        data={HOLD_OPTIONS}
        value={custom ? CUSTOM_HOLD : String(holdSeconds)}
        onChange={(value) => {
          setCustom(value === CUSTOM_HOLD);
          if (value !== CUSTOM_HOLD) onChange(Number(value));
        }}
      />
      {custom && <CustomHold holdSeconds={holdSeconds} onChange={onChange} />}
      <Text size="xs" c="dimmed">
        {T.holdHint}
      </Text>
    </>
  );
}

/** Своё значение: целое больше нуля и единица. Пока поле пустое, действует прежний срок. */
function CustomHold({ holdSeconds, onChange }: { holdSeconds: number; onChange: (seconds: number) => void }) {
  // Самая крупная единица, в которой срок целый: 7200 с открывается как 2 ч.
  const initialUnit = HOLD_UNITS.map((unit) => Number(unit.value)).filter((unit) => holdSeconds % unit === 0).at(-1) ?? 1;
  const [amount, setAmount] = useState<number | string>(holdSeconds / initialUnit);
  const [unit, setUnit] = useState(initialUnit);
  const lastAmount = useRef(holdSeconds / initialUnit);

  const commit = (nextAmount: number | string, nextUnit: number) => {
    if (typeof nextAmount !== 'number') return;
    lastAmount.current = nextAmount;
    onChange(nextAmount * nextUnit);
  };

  return (
    <Group gap="xs" wrap="nowrap">
      <NumberInput
        size="xs"
        flex={1}
        miw={0}
        aria-label={T.holdCustomAmount}
        min={1}
        max={HOLD_MAX_AMOUNT}
        clampBehavior="strict"
        allowDecimal={false}
        allowNegative={false}
        allowLeadingZeros={false}
        value={amount}
        onChange={(value) => {
          setAmount(value);
          commit(value, unit);
        }}
        onBlur={() => {
          if (typeof amount !== 'number') setAmount(lastAmount.current);
        }}
      />
      <SegmentedControl
        size="xs"
        aria-label={T.holdCustomUnit}
        data={HOLD_UNITS}
        value={String(unit)}
        onChange={(value) => {
          setUnit(Number(value));
          commit(amount, Number(value));
        }}
      />
    </Group>
  );
}
