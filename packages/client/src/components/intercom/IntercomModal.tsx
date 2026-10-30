import { Modal } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IntercomPanel, type IntercomDevice } from './IntercomPanel';

/**
 * Окно разговора поверх экрана (шаг 177): карточка устройства, «Пульт», а в
 * шаге 179 — входящий вызов. На узком экране (телефон охранника) — во весь
 * экран. Панель монтируется только в открытом окне: закрыли — поток,
 * микрофон и разговор закрываются вместе с ней.
 */
export function IntercomModal({ device, opened, onClose }: { device: IntercomDevice; opened: boolean; onClose: () => void }) {
  const narrow = useMediaQuery('(max-width: 48em)') ?? false;
  return (
    <Modal opened={opened} onClose={onClose} size="xl" fullScreen={narrow} withCloseButton={false} aria-label={device.name}>
      {opened && <IntercomPanel device={device} onClose={onClose} />}
    </Modal>
  );
}
