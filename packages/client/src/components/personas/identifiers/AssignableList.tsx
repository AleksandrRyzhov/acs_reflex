import { Group, Paper, Stack, Text, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ZodType } from 'zod';
import { usePermission } from '../../../hooks/usePermission';
import { applyServerFieldErrors, zodFormValidator } from '../../../lib/forms';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { ConfirmModal } from '../../common/ConfirmModal';
import { GatedButton } from '../../common/GatedButton';
import { OwnerLink } from './OwnerLink';

export interface AssignableItem {
  id: string;
  /** Номер для показа — моноширинным шрифтом. */
  number: string;
  /** Мелкие строки под номером: дата выдачи, нормализованная форма. */
  details: string[];
}

export interface AssignableListProps {
  title: string;
  items: AssignableItem[];
  limit: number;
  schema: ZodType<{ number: string }>;
  texts: {
    placeholder: string;
    empty: string;
    limitHint: string;
    revoke: string;
    confirmRevokeTitle: string;
    confirmRevokeMessage: (number: string) => string;
    assigned: string;
    revoked: string;
  };
  assign: (dto: { number: string }) => Promise<unknown>;
  revoke: (id: string) => Promise<void>;
}

/**
 * Список идентификаторов со слотами — общая часть карт и автономеров (шаг 69):
 * у них одинаковы лимит 5, выдача по Enter, ошибка занятости под полем и
 * отзыв через подтверждение. Отличаются только тексты, схема и API.
 */
export function AssignableList({ title, items, limit, schema, texts, assign, revoke }: AssignableListProps) {
  const queryClient = useQueryClient();
  const canUpdate = usePermission('personas.update');
  const [revoking, setRevoking] = useState<AssignableItem | null>(null);
  const full = items.length >= limit;

  const form = useForm<{ number: string }>({
    initialValues: { number: '' },
    validate: zodFormValidator(schema),
  });

  const assignMutation = useMutation({
    mutationFn: assign,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      notify.success(texts.assigned);
      form.reset();
    },
    onError: (error) => {
      // Занятый номер (cardTaken/plateTaken) — под полем, с владельцем в тексте.
      // Свой onError отключает общую нотификацию mutationCache, поэтому остальное — вручную.
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  const revokeMutation = useMutation({
    mutationFn: revoke,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      notify.success(texts.revoked);
      setRevoking(null);
    },
  });

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={4}>{title}</Title>
          <Text c="dimmed" size="sm">
            {UI_MESSAGES.personaIdentifiers.counter(items.length, limit)}
          </Text>
        </Group>

        {items.length === 0 && <Text c="dimmed">{texts.empty}</Text>}

        {items.map((item) => (
          <Group key={item.id} justify="space-between" wrap="nowrap">
            <Stack gap={0}>
              <Text ff="monospace">{item.number}</Text>
              {item.details.map((detail) => (
                <Text key={detail} c="dimmed" size="xs">
                  {detail}
                </Text>
              ))}
            </Stack>
            <GatedButton
              permission="personas.update"
              variant="subtle"
              color="red"
              size="compact-sm"
              onClick={() => setRevoking(item)}
            >
              {texts.revoke}
            </GatedButton>
          </Group>
        ))}

        {/* Без права изменения — только чтение: поле неактивно, кнопка с подсказкой (GatedButton). */}
        <form onSubmit={form.onSubmit((values) => assignMutation.mutate(values))}>
          <Group align="flex-start" wrap="nowrap">
            <TextInput
              placeholder={texts.placeholder}
              disabled={full || !canUpdate}
              description={full ? texts.limitHint : undefined}
              style={{ flex: 1 }}
              {...form.getInputProps('number')}
            />
            <GatedButton
              permission="personas.update"
              type="submit"
              disabled={full}
              loading={assignMutation.isPending}
            >
              {UI_MESSAGES.personaIdentifiers.assign}
            </GatedButton>
          </Group>
          {/* Ссылка живёт, пока висит ошибка поля: правка номера её снимает (clearInputErrorOnChange). */}
          {form.errors.number && <OwnerLink error={assignMutation.error} />}
        </form>
      </Stack>

      <ConfirmModal
        opened={revoking !== null}
        title={texts.confirmRevokeTitle}
        message={revoking ? texts.confirmRevokeMessage(revoking.number) : ''}
        confirmLabel={texts.revoke}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={revokeMutation.isPending}
        onConfirm={() => revoking && revokeMutation.mutate(revoking.id)}
        onClose={() => setRevoking(null)}
      />
    </Paper>
  );
}
