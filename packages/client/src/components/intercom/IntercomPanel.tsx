import { ActionIcon, Alert, Button, Group, Loader, Progress, Stack, Text, Title } from '@mantine/core';
import { useFullscreenElement } from '@mantine/hooks';
import { UI_MESSAGES, type DevicePlacement } from '@reflex/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { devicesApi } from '../../api/devices';
import { useCurrentUser } from '../../hooks/useCurrentUser';
import { intercomApi } from '../../api/intercom';
import { IntercomAudio } from '../../lib/intercom/intercom-audio';
import { useIntercomMedia, type IntercomMediaPhase } from '../../lib/intercom/use-intercom-media';
import { useIntercomTalk } from '../../lib/intercom/use-intercom-talk';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { GatedButton } from '../common/GatedButton';
import { DeviceStatusBadge } from '../devices/DeviceStatusBadge';
import { IconDoor, IconMaximize, IconMicrophone, IconMinimize, IconVideo, IconVolume, IconVolumeOff } from '../icons';

const T = UI_MESSAGES.intercom;

/** Скрытая вкладка без разговора дольше этого — поток прерывается (вернулись — подключается снова). */
const HIDDEN_STOP_MS = 60_000;

/** Что окну нужно знать об устройстве: карточка, пульт и вызов (шаг 179) дают это по-разному. */
export interface IntercomDevice {
  readonly id: string;
  readonly name: string;
  readonly placement: DevicePlacement | null;
}

/**
 * Окно разговора с терминалом (шаг 177, ADR-0033): видео с задержкой до
 * секунды, звук терминала, «Говорить» (переключатель или пробел), «Открыть
 * дверь» (`devices.control`), «Звук», «На весь экран».
 *
 * Всё живёт, пока окно смонтировано: закрыли окно или ушли со страницы —
 * поток рвётся, микрофон останавливается, разговор заканчивается. Скрытая
 * вкладка дольше минуты без разговора — тоже: видео никто не смотрит, а место
 * зрителя на сервере (не больше 4 на терминал) занято.
 */
export function IntercomPanel({ device, onClose }: { device: IntercomDevice; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { ref: fullscreenRef, toggle: toggleFullscreen, fullscreen } = useFullscreenElement<HTMLDivElement>();
  const { audio, ready: audioReady, suspended, resume, insecure } = useIntercomAudio();
  const [muted, setMuted] = useState(false);
  const talk = useIntercomTalk(device.id, audio);
  const talking = talk.state !== 'idle';
  const hiddenTooLong = useHiddenTooLong(talking);
  const media = useIntercomMedia({ deviceId: device.id }, audioReady && !hiddenTooLong, canvasRef, audio);
  const meId = useCurrentUser().data?.id;

  const status = useQuery({ queryKey: queryKeys.intercom.status(device.id), queryFn: () => intercomApi.status(device.id) });
  const deviceStatus = useQuery({ queryKey: queryKeys.devices.status(device.id), queryFn: () => devicesApi.status(device.id) });
  const online = deviceStatus.data?.state === 'online';
  // Свой разговор статус тоже покажет — «занято» только когда говорит другой пользователь. Свой же
  // из другой вкладки сервер заменит новым (шаг 179) — кнопка не гаснет.
  const talker = status.data?.talking ?? null;
  const otherTalker = !talking && talker !== null && talker.userId !== meId ? talker.userName : null;
  const canTalk = online && otherTalker === null && !insecure;

  const door = useMutation({
    mutationFn: () => devicesApi.controlDoor(device.id, 'open'),
    onSuccess: () => notify.success(UI_MESSAGES.devices.doorCommandDone.open),
  });

  useEffect(() => audio?.setMuted(muted), [audio, muted]);

  // «Нажми и говори»: пробел при фокусе в окне. Кнопка в фокусе пробелом не нажимается — он занят.
  const onKey = (event: KeyboardEvent<HTMLDivElement>, down: boolean) => {
    if (event.code !== 'Space') return;
    event.preventDefault();
    if (down && event.repeat) return;
    talk.hold(down && canTalk);
  };

  return (
    <Stack
      ref={fullscreenRef}
      gap="sm"
      className="rx-intercom-panel"
      tabIndex={-1}
      onKeyDown={(event) => onKey(event, true)}
      onKeyUp={(event) => onKey(event, false)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) talk.hold(false);
      }}
    >
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
        <Stack gap={2} miw={0}>
          <Group gap={8} wrap="nowrap" miw={0}>
            <span className="rx-section-icon">
              <IconVideo size={16} />
            </span>
            <Title order={4} lineClamp={1}>
              {device.name}
            </Title>
          </Group>
          <Text size="sm" c="dimmed" truncate>
            {device.placement
              ? T.placement(device.placement.territory.name, device.placement.outer?.name ?? null)
              : UI_MESSAGES.devices.notPlaced}
          </Text>
        </Stack>
        <Group gap="xs" wrap="nowrap">
          {deviceStatus.data && <DeviceStatusBadge status={deviceStatus.data} />}
          <ActionIcon
            variant="subtle"
            color="gray"
            aria-label={fullscreen ? T.exitFullscreen : T.fullscreen}
            onClick={() => void toggleFullscreen()}
          >
            {fullscreen ? <IconMinimize size={18} /> : <IconMaximize size={18} />}
          </ActionIcon>
        </Group>
      </Group>

      {insecure && (
        <Alert color="orange" title={T.mediaInsecure}>
          {T.mediaInsecureHow}
        </Alert>
      )}
      {media.videoSupport === 'unsupported' && <Alert color="orange">{T.videoUnsupported}</Alert>}

      {/* canvas смонтирован всегда: без видео поток всё равно нужен — в нём звук терминала. */}
      <div className="rx-intercom-stage" data-hidden={media.videoSupport === 'unsupported' || undefined}>
        <canvas ref={canvasRef} className="rx-intercom-canvas" />
        <StageCover phase={media.phase} onRetry={media.retry} />
        {talk.state === 'live' && (
          <span className="rx-intercom-on-air">
            <span className="rx-intercom-dot" />
            {T.onAir}
          </span>
        )}
        {suspended && (
          <Button className="rx-intercom-unmute" size="xs" variant="default" leftSection={<IconVolume size={16} />} onClick={resume}>
            {T.enableSound}
          </Button>
        )}
      </div>

      <Group justify="space-between" gap="sm">
        <Group gap="sm" wrap="nowrap" miw={0}>
          <Button
            color={talk.state === 'live' ? 'red' : undefined}
            leftSection={talk.state === 'live' ? <span className="rx-intercom-dot" data-on-button /> : <IconMicrophone size={18} />}
            aria-pressed={talk.toggled}
            loading={talk.state === 'starting'}
            disabled={!canTalk && !talking}
            onClick={talk.toggle}
          >
            {T.talk}
          </Button>
          {talk.state === 'live' && <LevelMeter level={talk.level} />}
          {otherTalker !== null && (
            <Text size="sm" c="dimmed" truncate>
              {T.talkBusy(otherTalker)}
            </Text>
          )}
        </Group>
        <Group gap="xs" wrap="nowrap">
          <GatedButton
            permission="devices.control"
            variant="default"
            leftSection={<IconDoor size={18} />}
            loading={door.isPending}
            disabled={!online}
            onClick={() => door.mutate()}
          >
            {T.openDoor}
          </GatedButton>
          <ActionIcon variant="default" size="lg" aria-label={muted ? T.soundOn : T.soundOff} onClick={() => setMuted((value) => !value)}>
            {muted ? <IconVolumeOff size={18} /> : <IconVolume size={18} />}
          </ActionIcon>
          <Button variant="subtle" color="gray" onClick={onClose}>
            {T.close}
          </Button>
        </Group>
      </Group>

      {talk.problem && (
        <Alert color="orange" title={talk.problem.message} withCloseButton onClose={talk.dismissProblem}>
          {talk.problem.hint}
        </Alert>
      )}

      <Text size="xs" c="dimmed" visibleFrom="sm">
        {T.pushToTalkHint}
      </Text>
    </Stack>
  );
}

/** Поверх видео: подключение, восстановление связи, конец потока с причиной и «Подключиться снова». */
export function StageCover({ phase, onRetry }: { phase: IntercomMediaPhase; onRetry: () => void }) {
  if (phase.kind === 'live') return null;
  if (phase.kind === 'connecting' || phase.kind === 'reconnecting') {
    return (
      <div className="rx-intercom-cover" data-dim={phase.kind === 'reconnecting' || undefined}>
        <Loader size="sm" color="gray" />
        <Text size="sm">{phase.kind === 'connecting' ? T.connecting : T.reconnecting}</Text>
      </div>
    );
  }
  return (
    <div className="rx-intercom-cover" data-dim>
      <Text size="sm" maw={420}>
        {phase.kind === 'ended' ? T.mediaEndReasons[phase.reason] : phase.message}
      </Text>
      <Button size="xs" variant="default" onClick={onRetry}>
        {T.retry}
      </Button>
    </div>
  );
}

/** Полоска уровня микрофона: читает RMS из ворклета 10 раз в секунду — перерисовывается только она. */
export function LevelMeter({ level }: { level: RefObject<number> }) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    // Корень — речь (RMS 0,05–0,2) заполняет полоску на треть–две трети, тишина почти не видна.
    const timer = setInterval(() => setValue(Math.min(100, Math.round(Math.sqrt(level.current) * 140))), 100);
    return () => clearInterval(timer);
  }, [level]);
  return <Progress value={value} w={72} size="sm" color="green" transitionDuration={0} aria-label={T.level} />;
}

/**
 * Звук окна: `IntercomAudio` создаётся при открытии (браузер нет Web Audio —
 * `null`, видео идёт без звука). `ready` — попытка сделана: поток видео ждёт
 * её, иначе кадр `init` со звуком пришёл бы раньше проигрывателя.
 *
 * `insecure` — страница не по HTTPS и не с `localhost` (шаг 229): ворклетов и
 * микрофона у браузера там нет, окно говорит об этом, а не молчит.
 */
export function useIntercomAudio() {
  const [audio, setAudio] = useState<IntercomAudio | null>(null);
  const [ready, setReady] = useState(false);
  const [suspended, setSuspended] = useState(false);
  const insecure = !window.isSecureContext;

  useEffect(() => {
    let created: IntercomAudio | null = null;
    try {
      if (window.isSecureContext) created = new IntercomAudio(() => setSuspended(created?.suspended ?? false));
    } catch {
      created = null;
    }
    setAudio(created);
    setSuspended(created?.suspended ?? false);
    setReady(true);
    return () => {
      created?.close();
      setAudio(null);
      setReady(false);
    };
  }, []);

  return { audio, ready, suspended, insecure, resume: () => void audio?.resume() };
}

/** Вкладка скрыта дольше `HIDDEN_STOP_MS`, пока не идёт разговор; вернулись — `false`. */
function useHiddenTooLong(paused: boolean): boolean {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      if (document.visibilityState === 'visible') setExpired(false);
      else if (!paused) timer = setTimeout(() => setExpired(true), HIDDEN_STOP_MS);
    };
    update();
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [paused]);
  return expired;
}
