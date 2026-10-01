import { Alert, Anchor, Button, Center, Grid, Loader, Stack } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, createRoute, useParams } from '@tanstack/react-router';
import { ApiError } from '../api/client';
import { personasApi } from '../api/personas';
import { RecentAccessEvents } from '../components/access-events/RecentAccessEvents';
import { NoAccess } from '../components/common/NoAccess';
import { BackToList } from '../components/personas/BackToList';
import { PersonaDevicesSection } from '../components/personas/card/PersonaDevicesSection';
import { PersonaHeader } from '../components/personas/card/PersonaHeader';
import { PersonaNote } from '../components/personas/card/PersonaNote';
import { CardsBlock } from '../components/personas/identifiers/CardsBlock';
import { PhotoBlock } from '../components/personas/identifiers/PhotoBlock';
import { PinBlock } from '../components/personas/identifiers/PinBlock';
import { PlatesBlock } from '../components/personas/identifiers/PlatesBlock';
import { PermissionGate } from '../components/PermissionGate';
import { queryKeys } from '../lib/query-keys';
import { rootRoute } from './root';

/**
 * Карточка сотрудника (шаги 69–70): шапка-профиль с фактами и действиями,
 * под ней две колонки — слева то, с чем работают чаще (карты, автономера,
 * проходы), справа — фото, пин-код, устройства и примечание.
 *
 * История изменений (шаг 74) — по кнопке в шапке, в шторке. Разделы под
 * своими правами (устройства, проходы) без права скрыты целиком.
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
          <Stack gap={4}>
            <Anchor component={Link} to="/personas">
              {UI_MESSAGES.personas.title}
            </Anchor>
            {/* Сюда ведут ссылки журнала на удалённых (шаг 70) — искать их в корзине (шаг 78). */}
            <Anchor component={Link} to="/personas/deleted">
              {UI_MESSAGES.personaTrash.title}
            </Anchor>
          </Stack>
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

          <Grid gap="md" align="flex-start">
            <Grid.Col span={{ base: 12, md: 7, xl: 8 }}>
              <Stack gap="md">
                <CardsBlock persona={persona.data} />
                <PlatesBlock persona={persona.data} />
                {/* Шаг 105: проходы — отдельное право, раздел без него скрыт. */}
                <PermissionGate permission="accessEvents.view">
                  <RecentAccessEvents subject={{ personaId: persona.data.id }} />
                </PermissionGate>
              </Stack>
            </Grid.Col>

            <Grid.Col span={{ base: 12, md: 5, xl: 4 }}>
              <Stack gap="md">
                <PhotoBlock persona={persona.data} />
                <PinBlock persona={persona.data} />
                {/* Шаг 118: состояние на устройствах — их право, без него раздел скрыт. */}
                <PermissionGate permission="devices.view">
                  <PersonaDevicesSection personaId={persona.data.id} />
                </PermissionGate>
                <PersonaNote persona={persona.data} />
              </Stack>
            </Grid.Col>
          </Grid>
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
