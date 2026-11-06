import { Modal } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IntercomCallPanel, type IntercomCallSession } from './IntercomCallPanel';
import { IntercomPanel, type IntercomDevice } from './IntercomPanel';

/**
 * Окно разговора поверх экрана (шаг 177): карточка устройства, «Пульт» и
 * отвеченный вызов (`call`, шаг 179). На узком экране (телефон охранника) — во
 * весь экран. Панель монтируется только в открытом окне: закрыли — поток,
 * микрофон и разговор закрываются вместе с ней.
 *
 * В вызове `onClose` кладёт трубку, поэтому Esc и щелчок мимо окна его не
 * закрывают — только «Завершить».
 */
export function IntercomModal({
  device,
  opened,
  onClose,
  call,
  onMediaLive,
}: {
  device: IntercomDevice;
  opened: boolean;
  onClose: () => void;
  call?: IntercomCallSession;
  onMediaLive?: () => void;
}) {
  const narrow = useMediaQuery('(max-width: 48em)') ?? false;
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="xl"
      fullScreen={narrow}
      withCloseButton={false}
      closeOnEscape={!call}
      closeOnClickOutside={!call}
      aria-label={device.name}
    >
      {opened &&
        (call ? (
          <IntercomCallPanel call={call} onClose={onClose} onMediaLive={onMediaLive ?? noop} />
        ) : (
          <IntercomPanel device={device} onClose={onClose} />
        ))}
    </Modal>
  );
}

function noop(): void {}
