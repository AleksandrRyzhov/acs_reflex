import { Button, Group, Loader, Paper, Stack, Text, Tooltip } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { useNow } from '../../hooks/useNow';
import { isCallRingBlocked, isCallRingEnabled, unlockCallRing } from '../../lib/call-ring';
import type { DockEntry } from '../../lib/intercom/call-dock';
import { useIntercomMedia } from '../../lib/intercom/use-intercom-media';
import { IconPhone, IconPhoneOff } from '../icons';

const T = UI_MESSAGES.intercom.calls;

/**
 * Карточка звонка в доке (шаг 179): номер, терминал, сколько звонит, живое
 * превью без звука, «Ответить» / «Отклонить». `Enter` на карточке — ответить,
 * `Esc` — отклонить.
 *
 * `connecting` — я ответил, окно разговора открывается: карточка ещё живёт под
 * ним и держит поток превью, пока не пошёл поток окна (иначе сервер, увидев,
 * что у оператора не осталось потоков устройства, закрыл бы разговор).
 * Превью стоит в дереве на одном месте в обоих режимах — поток не переоткрывается.
 */
export function IncomingCallCard({
  entry,
  connecting,
  answering,
  focusRequest,
  onAnswer,
  onDecline,
}: {
  entry: DockEntry;
  connecting: boolean;
  answering: boolean;
  /** Меняется — карточка берёт фокус (щелчок по уведомлению браузера). */
  focusRequest: number;
  onAnswer: () => void;
  onDecline: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const now = useNow(1_000);
  const { view } = entry;
  const ringing = entry.kind === 'ringing';
  const preview = ringing || connecting;
  const soundBlocked = ringing && isCallRingEnabled() && isCallRingBlocked();

  // Новый звонок — фокус на карточку, если человек не печатает в поле: иначе его Enter ответил бы на вызов.
  useEffect(() => {
    if (!ringing) return;
    if (focusRequest === 0 && isTyping()) return;
    ref.current?.focus({ preventScroll: true });
    // Только при появлении и по запросу, а не на каждую смену состояния.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!ringing || answering) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onDecline();
    } else if (event.key === 'Enter' && event.target === event.currentTarget) {
      // Enter на кнопке внутри — её собственное нажатие, не ответ.
      event.preventDefault();
      onAnswer();
    }
  };

  const status =
    entry.kind === 'taken'
      ? T.answeredBy(entry.name)
      : entry.kind === 'missed'
        ? T.missed
        : connecting
          ? T.connecting
          : null;

  return (
    <Paper
      ref={ref}
      shadow="lg"
      className="rx-call-card"
      data-state={connecting ? 'connecting' : entry.kind}
      data-attention={soundBlocked || undefined}
      tabIndex={0}
      role="group"
      aria-label={T.announce(view.number.number, view.device.name)}
      onKeyDown={onKeyDown}
      onClick={() => {
        if (soundBlocked) void unlockCallRing();
      }}
    >
      <Stack gap={8}>
        <Group justify="space-between" wrap="nowrap" gap="xs" align="flex-start">
          <Group gap={8} wrap="nowrap" miw={0}>
            <span className="rx-section-icon">
              <IconPhone size={16} />
            </span>
            <Text fw={600} size="sm" lineClamp={2}>
              {T.cardTitle(view.number.number, view.number.name)}
            </Text>
          </Group>
          {ringing && (
            <Text size="xs" c="dimmed" className="rx-call-timer">
              {T.ringingFor((now - entry.since) / 1_000)}
            </Text>
          )}
        </Group>
        <Text size="sm" c="dimmed" truncate mt={-6}>
          {T.fromDevice(view.device.name)}
        </Text>

        {preview && <CallPreview callId={view.callId} />}

        {status !== null && (
          <Text size="sm" fw={500} className="rx-call-status">
            {status}
          </Text>
        )}
        {soundBlocked && (
          <Text size="xs" c="orange">
            {T.soundBlocked}
          </Text>
        )}

        {ringing && (
          <Group gap="xs" grow wrap="nowrap">
            <Tooltip label={T.declineOnlyMine} disabled={view.recipientCount <= 1} multiline w={240}>
              <Button color="red" variant="light" leftSection={<IconPhoneOff size={16} />} disabled={answering} onClick={onDecline}>
                {T.decline}
              </Button>
            </Tooltip>
            <Button color="green" leftSection={<IconPhone size={16} />} loading={answering} onClick={onAnswer}>
              {T.answer}
            </Button>
          </Group>
        )}
        {ringing && (
          <Text size="xs" c="dimmed" visibleFrom="sm">
            {T.keyboardHint}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

/** Превью без звука: поток вызова, звук не играет (проигрывателя нет). */
function CallPreview({ callId }: { callId: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const media = useIntercomMedia({ callId }, true, canvasRef, null);
  return (
    <div className="rx-call-preview">
      <canvas ref={canvasRef} className="rx-intercom-canvas" />
      {(media.phase.kind === 'connecting' || media.phase.kind === 'reconnecting') && (
        <div className="rx-intercom-cover">
          <Loader size="xs" color="gray" />
        </div>
      )}
      {media.phase.kind === 'failed' && (
        <div className="rx-intercom-cover">
          <Text size="xs">{media.phase.message}</Text>
        </div>
      )}
    </div>
  );
}

function isTyping(): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  return active.isContentEditable || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT';
}
