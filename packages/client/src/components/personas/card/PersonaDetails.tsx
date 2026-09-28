import { Paper, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { UI_MESSAGES, type PersonaDetail } from '@reflex/shared';
import type { ReactNode } from 'react';
import { formatDateTime } from '../../../lib/format';

const T = UI_MESSAGES.personaCard;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack gap={2}>
      <Text size="sm" c="dimmed">
        {label}
      </Text>
      {children}
    </Stack>
  );
}

/** «Сведения» карточки сотрудника (шаг 70): телефон, номер в терминале (шаг 91), примечание, даты создания и изменения. */
export function PersonaDetails({ persona }: { persona: PersonaDetail }) {
  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={3}>{T.detailsTitle}</Title>
        {/* На узком экране — одна колонка. */}
        <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="md">
          <Field label={T.phone}>
            <Text>{persona.phone ?? UI_MESSAGES.common.emptyValue}</Text>
          </Field>
          <Field label={T.terminalNo}>
            <Text>{persona.terminalNo}</Text>
          </Field>
          <Field label={T.createdAt}>
            <Text>{formatDateTime(persona.createdAt)}</Text>
          </Field>
          <Field label={T.updatedAt}>
            <Text>{formatDateTime(persona.updatedAt)}</Text>
          </Field>
        </SimpleGrid>
        <Field label={T.note}>
          {/* pre-wrap — переносы строк примечания как их ввели. */}
          <Text style={{ whiteSpace: 'pre-wrap' }}>{persona.note ?? UI_MESSAGES.common.emptyValue}</Text>
        </Field>
      </Stack>
    </Paper>
  );
}
