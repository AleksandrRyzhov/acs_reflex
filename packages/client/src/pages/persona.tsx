import { Alert, Anchor, Button, Center, Grid, Loader, SimpleGrid, Stack, Text } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { ApiError } from '../api/client';
import { personasApi } from '../api/personas';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { SectionCard } from '../components/common/SectionCard';
import { IconFaceId } from '../components/icons';
import { BackToList } from '../components/personas/BackToList';
import { PersonaHeader } from '../components/personas/card/PersonaHeader';
import { PersonaDetailsForm } from '../components/personas/PersonaDetailsForm';
import { CardsBlock } from '../components/personas/identifiers/CardsBlock';
import { PinBlock } from '../components/personas/identifiers/PinBlock';
import { PlatesBlock } from '../components/personas/identifiers/PlatesBlock';
import { PermissionGate } from '../components/PermissionGate';
import { PersonaWorkTimeBlocks } from '../components/work-time/PersonaWorkTimeBlocks';
import { queryKeys } from '../lib/query-keys';

/** Колонки профиля: слева данные сотрудника, справа идентификаторы. */
const MAIN_SPAN = { base: 12, md: 7, xl: 8 };
const SIDE_SPAN = { base: 12, md: 5, xl: 4 };

/**
 * Профиль сотрудника (шаги 69–70): шапка с фото и действиями, под ней две
 * колонки — слева данные сотрудника (редактируются на месте), справа один блок
 * «Идентификаторы» (пин-код, карты, автономера). Ниже рядом — рабочее время и
 * отсутствия (шаг 152). Фото — в шапке.
 *
 * Ничего не прыгает от данных: у карт и автономеров строк всегда по лимиту
 * (AssignableList), а блок идентификаторов тянется до высоты формы — низы
 * колонок совпадают при любом числе выданных.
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

          <Grid gap="md">
            <Grid.Col span={MAIN_SPAN}>
              {/* key — другой сотрудник в том же маршруте получает свежую форму. */}
              <PersonaDetailsForm key={persona.data.id} persona={persona.data} />
            </Grid.Col>

            <Grid.Col span={SIDE_SPAN} className="rx-profile-side">
              <SectionCard title={UI_MESSAGES.personaIdentifiers.sectionTitle} icon={<IconFaceId size={16} />}>
                <Stack gap={20}>
                  <PinBlock persona={persona.data} />
                  <CardsBlock persona={persona.data} />
                  <PlatesBlock persona={persona.data} />
                </Stack>
              </SectionCard>
            </Grid.Col>
          </Grid>

          {/* Рабочее время и отсутствия (шаг 152) — рядом, одной высоты; без права workTime.view ряда нет. */}
          <PermissionGate permission="workTime.view">
            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
              <PersonaWorkTimeBlocks persona={persona.data} />
            </SimpleGrid>
          </PermissionGate>
        </>
      )}
    </Stack>
  );
}

/**
 * Создание сотрудника — тот же профиль с пустыми полями. Идентификаторы
 * привязываются к сотруднику, поэтому появляются после сохранения: форма
 * сама переводит в профиль созданного.
 */
function NewPersonaPage() {
  const { departmentId } = useSearch({ from: '/personas/new' });

  return (
    <Stack gap="md">
      <PageHeader above={<BackToList />} title={UI_MESSAGES.personaForm.createTitle} />

      <Grid gap="md" align="flex-start">
        <Grid.Col span={MAIN_SPAN}>
          <PersonaDetailsForm initialDepartmentId={departmentId} />
        </Grid.Col>

        <Grid.Col span={SIDE_SPAN}>
          <SectionCard title={UI_MESSAGES.personaForm.identifiersTitle} icon={<IconFaceId size={16} />}>
            <Text size="sm" c="dimmed">
              {UI_MESSAGES.personaForm.identifiersAfterSave}
            </Text>
          </SectionCard>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function PersonaRouteComponent() {
  return (
    <PermissionGate permission="personas.view" fallback={<NoAccess />}>
      <PersonaPage />
    </PermissionGate>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function PersonaNewRouteComponent() {
  return (
    <PermissionGate permission="personas.create" fallback={<NoAccess />}>
      <NewPersonaPage />
    </PermissionGate>
  );
}
