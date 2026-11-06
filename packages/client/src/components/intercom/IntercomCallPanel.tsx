import { ActionIcon, Alert, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useFullscreenElement } from '@mantine/hooks';
import { UI_MESSAGES, type IncomingCallView } from '@reflex/shared';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { intercomApi } from '../../api/intercom';
import { usePermission } from '../../hooks/usePermission';
import { useCallTalk } from '../../lib/intercom/use-call-talk';
import { useIntercomMedia } from '../../lib/intercom/use-intercom-media';
import { notify } from '../../lib/notify';
import { IconDoor, IconMaximize, IconMinimize, IconPhone, IconPhoneOff, IconVolume, IconVolumeOff } from '../icons';
import { LevelMeter, StageCover, useIntercomAudio } from './IntercomPanel';

const T = UI_MESSAGES.intercom;

/** Отвеченный вызов: что окну нужно от дока (шаг 179). */
export interface IntercomCallSession {
  readonly callId: string;
  readonly talkId: string;
  readonly view: IncomingCallView;
}

/**
 * Разговор по вызову (шаг 179): то же окно, что «Видео и разговор» шага 177,
 * но разговор уже открыт ответом — микрофон идёт сразу, без «Говорить».
 * Видео — поток вызова (`GET /intercom/calls/:callId/media`), со звуком после ответа.
 *
 * «Открыть дверь» — если у номера `canOpenDoor` или у пользователя
 * `devices.control` (сервер проверит сам). «Завершить» кладёт трубку на
 * терминале. `onMediaLive` — поток окна пошёл: док может закрыть поток превью,
 * не оборвав разговор (сервер закрывает его, когда у оператора не осталось
 * ни одного потока устройства).
 */
export function IntercomCallPanel({
  call,
  onClose,
  onMediaLive,
}: {
  call: IntercomCallSession;
  onClose: () => void;
  onMediaLive: () => void;
}) {
  const { view } = call;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { ref: fullscreenRef, toggle: toggleFullscreen, fullscreen } = useFullscreenElement<HTMLDivElement>();
  const { audio, ready: audioReady, suspended, resume, insecure } = useIntercomAudio();
  const [muted, setMuted] = useState(false);
  const media = useIntercomMedia({ callId: call.callId }, audioReady, canvasRef, audio);
  const talk = useCallTalk(call.talkId, audio, audioReady);
  const control = usePermission('devices.control');
  const canOpenDoor = view.number.canOpenDoor || control;

  useEffect(() => audio?.setMuted(muted), [audio, muted]);

  // Поток окна открыт (или окончательно не открылся) — превью в карточке больше не держит разговор.
  const mediaSettled = media.phase.kind === 'live' || media.phase.kind === 'failed' || media.phase.kind === 'ended';
  useEffect(() => {
    if (mediaSettled) onMediaLive();
  }, [mediaSettled, onMediaLive]);

  const door = useMutation({
    mutationFn: () => intercomApi.door(call.callId),
    onSuccess: () => notify.success(UI_MESSAGES.devices.doorCommandDone.open),
  });

  return (
    <Stack ref={fullscreenRef} gap="sm" className="rx-intercom-panel">
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
        <Stack gap={2} miw={0}>
          <Group gap={8} wrap="nowrap" miw={0}>
            <span className="rx-section-icon">
              <IconPhone size={16} />
            </span>
            <Title order={4} lineClamp={1}>
              {view.device.name}
            </Title>
          </Group>
          <Text size="sm" c="dimmed" truncate>
            {T.calls.callNumber(view.number.number, view.number.name)}
            {view.device.placement && ` · ${T.placement(view.device.placement.territory.name, view.device.placement.outer?.name ?? null)}`}
          </Text>
        </Stack>
        <ActionIcon
          variant="subtle"
          color="gray"
          aria-label={fullscreen ? T.exitFullscreen : T.fullscreen}
          onClick={() => void toggleFullscreen()}
        >
          {fullscreen ? <IconMinimize size={18} /> : <IconMaximize size={18} />}
        </ActionIcon>
      </Group>

      {insecure && (
        <Alert color="orange" title={T.mediaInsecure}>
          {T.mediaInsecureHow}
        </Alert>
      )}
      {media.videoSupport === 'unsupported' && <Alert color="orange">{T.videoUnsupported}</Alert>}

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
        <Group gap="sm" wrap="nowrap" miw={0}>{talk.state === 'live' && <LevelMeter level={talk.level} />}</Group>
        <Group gap="xs" wrap="nowrap">
          {canOpenDoor && (
            <Button variant="default" leftSection={<IconDoor size={18} />} loading={door.isPending} onClick={() => door.mutate()}>
              {T.openDoor}
            </Button>
          )}
          <ActionIcon variant="default" size="lg" aria-label={muted ? T.soundOn : T.soundOff} onClick={() => setMuted((value) => !value)}>
            {muted ? <IconVolumeOff size={18} /> : <IconVolume size={18} />}
          </ActionIcon>
          <Button
            color="red"
            leftSection={<IconPhoneOff size={18} />}
            onClick={() => {
              talk.stop();
              onClose();
            }}
          >
            {T.calls.hangUp}
          </Button>
        </Group>
      </Group>

      {talk.problem && (
        <Alert color="orange" title={talk.problem.message}>
          {talk.problem.hint}
        </Alert>
      )}
    </Stack>
  );
}
