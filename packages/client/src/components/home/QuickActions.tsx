import { Button, Group } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { Link } from '@tanstack/react-router';
import { usePermission } from '../../hooks/usePermission';
import { IconCamera, IconHistory, IconPlus, IconRemote } from '../icons';

/**
 * Частые действия поста и бюро пропусков — одной строкой кнопок, только
 * доступные оператору. Не дублирует меню целиком: разделы — в меню слева.
 */
export function QuickActions() {
  const canCreatePersona = usePermission('personas.create');
  const canViewJournal = usePermission('journal.view');
  const canViewPhotoControl = usePermission('photoControl.view');
  const canControlDoors = usePermission('devices.control');

  if (!canCreatePersona && !canViewJournal && !canViewPhotoControl && !canControlDoors) return null;

  return (
    <Group gap="sm">
      {canCreatePersona && (
        <Button component={Link} to="/personas/new" leftSection={<IconPlus size={16} />}>
          {UI_MESSAGES.personas.addItem}
        </Button>
      )}
      {canViewJournal && (
        <Button component={Link} to="/journal" variant="default" leftSection={<IconHistory size={16} />}>
          {UI_MESSAGES.nav.journal}
        </Button>
      )}
      {canViewPhotoControl && (
        <Button component={Link} to="/photo-control" variant="default" leftSection={<IconCamera size={16} />}>
          {UI_MESSAGES.nav.photoControl}
        </Button>
      )}
      {canControlDoors && (
        <Button component={Link} to="/remote" variant="default" leftSection={<IconRemote size={16} />}>
          {UI_MESSAGES.nav.remote}
        </Button>
      )}
    </Group>
  );
}
