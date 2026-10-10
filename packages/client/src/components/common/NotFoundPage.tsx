import { Button } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { Link } from '@tanstack/react-router';
import { IconMapPin } from '../icons';
import { EmptyBlock } from './EmptyBlock';

/** Несуществующий адрес — внутри каркаса приложения, с дорогой на главную. */
export function NotFoundPage() {
  return (
    <EmptyBlock
      icon={<IconMapPin size={22} />}
      title={UI_MESSAGES.routing.notFoundTitle}
      description={UI_MESSAGES.routing.notFoundDescription}
      action={
        <Button component={Link} to="/" variant="default">
          {UI_MESSAGES.routing.toHome}
        </Button>
      }
    />
  );
}
