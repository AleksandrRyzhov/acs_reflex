import { Anchor } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { Link } from '@tanstack/react-router';
import { ApiError } from '../../../api/client';

/**
 * Ссылка на владельца занятого номера под полем (шаг 70). `cardTaken` и
 * `plateTaken` несут `fieldErrors`, поэтому уходят под поле, а не в
 * нотификацию — и ссылку, которую дала бы нотификация, нужно показать здесь.
 * Ничего не рисует, если в ошибке нет `params.personaId`.
 */
export function OwnerLink({ error }: { error: unknown }) {
  if (!(error instanceof ApiError)) return null;
  const personaId = error.params?.personaId;
  if (typeof personaId !== 'string') return null;

  return (
    <Anchor
      size="sm"
      // renderRoot, а не component={Link}: полиморфный component теряет типы params маршрута.
      renderRoot={(props) => <Link {...props} to="/personas/$personaId" params={{ personaId }} />}
    >
      {UI_MESSAGES.personaIdentifiers.openOwner}
    </Anchor>
  );
}
