import { Alert, Anchor, Button, Center, Loader, Stack } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, createRoute, useCanGoBack, useNavigate, useParams, useRouter } from '@tanstack/react-router';
import { ApiError } from '../api/client';
import { personasApi } from '../api/personas';
import { NoAccess } from '../components/common/NoAccess';
import { PersonaDetails } from '../components/personas/card/PersonaDetails';
import { PersonaHeader } from '../components/personas/card/PersonaHeader';
import { IdentifiersSection } from '../components/personas/identifiers/IdentifiersSection';
import { PermissionGate } from '../components/PermissionGate';
import { queryKeys } from '../lib/query-keys';
import { rootRoute } from './root';

/**
 * «← К списку» — назад по истории, а не переход на /personas: фильтры,
 * поиск и страница списка живут в URL (шаг 60) и так сохраняются. Если
 * карточку открыли по прямой ссылке или в новой вкладке, возвращаться
 * некуда — тогда на список без фильтров.
 */
function BackToList() {
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const navigate = useNavigate();

  return (
    <Button
      variant="subtle"
      px={0}
      w="fit-content"
      onClick={() => (canGoBack ? router.history.back() : void navigate({ to: '/personas' }))}
    >
      {UI_MESSAGES.personaIdentifiers.backToList}
    </Button>
  );
}

/**
 * Карточка сотрудника (шаги 69–70): шапка с действиями, сведения и под
 * ними идентификаторы.
 */
function PersonaPage() {
  const { personaId } = useParams({ from: '/personas/$personaId' });

  const persona = useQuery({
    queryKey: queryKeys.personas.detail(personaId),
    queryFn: () => personasApi.get(personaId),
  });

  // 404 — сотрудника нет или он удалён (в том числе пока карточка была открыта:
  // SSE persona.deleted перечитает её и попадёт сюда же).
  const notFound = persona.isError && persona.error instanceof ApiError && persona.error.status === 404;

  return (
    <Stack gap="md">
      <BackToList />

      {persona.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {notFound && (
        <Alert color="yellow" title={UI_MESSAGES.personaIdentifiers.notFound}>
          <Anchor component={Link} to="/personas">
            {UI_MESSAGES.personas.title}
          </Anchor>
        </Alert>
      )}

      {persona.isError && !notFound && (
        <Alert color="red" title={persona.error.message}>
          <Button variant="light" onClick={() => persona.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {persona.isSuccess && (
        <>
          <PersonaHeader persona={persona.data} />
          <PersonaDetails persona={persona.data} />
          <IdentifiersSection persona={persona.data} />
        </>
      )}
    </Stack>
  );
}

export const personaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas/$personaId',
  component: () => (
    <PermissionGate permission="personas.view" fallback={<NoAccess />}>
      <PersonaPage />
    </PermissionGate>
  ),
});
