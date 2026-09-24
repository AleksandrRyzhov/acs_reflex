import { SimpleGrid, Stack, Title } from '@mantine/core';
import { UI_MESSAGES, type PersonaDetail } from '@reflex/shared';
import { CardsBlock } from './CardsBlock';
import { PhotoBlock } from './PhotoBlock';
import { PinBlock } from './PinBlock';
import { PlatesBlock } from './PlatesBlock';

/**
 * Блок «Идентификаторы» карточки сотрудника (шаг 69). Каждый блок сам
 * инвалидирует `personas.all` после мутации — перечитываются и карточка,
 * и список; SSE делает то же для других вкладок.
 */
export function IdentifiersSection({ persona }: { persona: PersonaDetail }) {
  return (
    <Stack gap="md">
      <Title order={3}>{UI_MESSAGES.personaIdentifiers.sectionTitle}</Title>
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <CardsBlock persona={persona} />
        <PlatesBlock persona={persona} />
        <PinBlock persona={persona} />
        <PhotoBlock persona={persona} />
      </SimpleGrid>
    </Stack>
  );
}
