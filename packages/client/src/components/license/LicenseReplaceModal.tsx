import { Modal } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { LicenseReplaceForm } from './LicenseReplaceForm';

/** Окно замены ключа (ADR-0027) — из баннеров лицензии и раздела «Система». */
export function LicenseReplaceModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  return (
    <Modal opened={opened} onClose={onClose} title={UI_MESSAGES.license.replaceTitle} size="lg">
      {opened && <LicenseReplaceForm onSuccess={onClose} />}
    </Modal>
  );
}
