import { Badge, Group, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { ZodType } from 'zod';
import { usePermission } from '../../../hooks/usePermission';
import { applyServerFieldErrors, zodFormValidator } from '../../../lib/forms';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { ConfirmModal } from '../../common/ConfirmModal';
import { GatedButton } from '../../common/GatedButton';
import { SectionCard } from '../../common/SectionCard';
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
  /** Иконка шапки блока (size 16). */
  icon: ReactNode;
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
  /**
   * Другой способ получить номер (шаг 124: «Считать терминалом» у карт) — под
   * полем, пока есть свободный слот; `fill` подставляет номер в поле, выдаёт оператор.
   */
  fillAction?: (fill: (number: string) => void) => ReactNode;
}

/**
 * Список идентификаторов со слотами — общая часть карт и автономеров (шаг 69):
 * у них одинаковы лимит 5, выдача по Enter, ошибка занятости под полем и
 * отзыв через подтверждение. Отличаются только тексты, схема и API.
 */
export function AssignableList({ title, icon, items, limit, schema, texts, assign, revoke, fillAction }: AssignableListProps) {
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
    <SectionCard
      title={title}
      icon={icon}
      aside={
        <Badge color={full ? 'orange' : 'gray'} variant="light">
          {UI_MESSAGES.personaIdentifiers.counter(items.length, limit)}
        </Badge>
      }
    >
      {items.length === 0 && (
        <Text size="sm" c="dimmed">
          {texts.empty}
        </Text>
      )}

      {items.length > 0 && (
        <div className="rx-id-list">
          {items.map((item) => (
            <div key={item.id} className="rx-id-row">
              <div style={{ minWidth: 0 }}>
                <Text size="sm" fw={600} ff="monospace" truncate>
                  {item.number}
                </Text>
                <Text c="dimmed" size="xs" truncate>
                  {item.details.join(' · ')}
                </Text>
              </div>
              <GatedButton
                permission="personas.update"
                variant="subtle"
                color="red"
                size="compact-sm"
                onClick={() => setRevoking(item)}
              >
                {texts.revoke}
              </GatedButton>
            </div>
          ))}
        </div>
      )}

      {/* Лимит — подсказка вместо поля: поле, в которое нельзя ничего ввести, только путает. */}
      {full ? (
        <Text size="xs" c="dimmed">
          {texts.limitHint}
        </Text>
      ) : (
        // Без права изменения — только чтение: поле неактивно, кнопка с подсказкой (GatedButton).
        <form onSubmit={form.onSubmit((values) => assignMutation.mutate(values))}>
          <Group align="flex-start" wrap="nowrap" gap="xs">
            <TextInput
              placeholder={texts.placeholder}
              disabled={!canUpdate}
              style={{ flex: 1 }}
              {...form.getInputProps('number')}
            />
            <GatedButton
              permission="personas.update"
              type="submit"
              variant="light"
              loading={assignMutation.isPending}
            >
              {UI_MESSAGES.personaIdentifiers.assign}
            </GatedButton>
          </Group>
          {/* Ссылка живёт, пока висит ошибка поля: правка номера её снимает (clearInputErrorOnChange). */}
          {form.errors.number && <OwnerLink error={assignMutation.error} />}
          {fillAction?.((number) => form.setFieldValue('number', number))}
        </form>
      )}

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
    </SectionCard>
  );
}
