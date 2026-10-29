import { ActionIcon, Badge, Button, Text, TextInput, Tooltip } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { ZodType } from 'zod';
import { usePermission } from '../../../hooks/usePermission';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../../lib/forms';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { ConfirmModal } from '../../common/ConfirmModal';
import { FormSection } from '../../common/FormSection';
import { IconPlus, IconX } from '../../icons';

export interface AssignableItem {
  id: string;
  /** Номер для показа — моноширинным шрифтом. */
  number: string;
  /** Мелкие пометки под номером: дата выдачи, нормализованная форма. */
  details: string[];
}

export interface AssignableListProps {
  title: string;
  /** Иконка заголовка раздела (size 16). */
  icon: ReactNode;
  items: AssignableItem[];
  limit: number;
  schema: ZodType<{ number: string }>;
  texts: {
    placeholder: string;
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
   * Другой способ получить номер (шаг 124: «Считать терминалом» у карт) — кнопкой
   * в строке ввода; `fill` подставляет номер в поле, выдаёт оператор.
   */
  fillAction?: (fill: (number: string) => void) => ReactNode;
}

/**
 * Идентификаторы со слотами — общая часть карт и автономеров (шаг 69): лимит 5,
 * выдача по Enter, ошибка занятости под списком, отзыв через подтверждение.
 *
 * Строк всегда столько, сколько лимит: выданные, строка ввода в первом
 * свободном слоте, остальные — пустые. Выдача и отзыв меняют содержимое
 * строк, а не их число — карточка не прыгает (docs/ui/DESIGN.md).
 */
export function AssignableList({ title, icon, items, limit, schema, texts, assign, revoke, fillAction }: AssignableListProps) {
  const queryClient = useQueryClient();
  const canUpdate = usePermission('personas.update');
  const [revoking, setRevoking] = useState<AssignableItem | null>(null);
  const full = items.length >= limit;
  // Без права изменения строки ввода нет — свободные слоты просто пустые.
  const withInput = canUpdate && !full;
  const freeCount = Math.max(0, limit - items.length - (withInput ? 1 : 0));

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
      // Занятый номер (cardTaken/plateTaken) — под списком, с владельцем в тексте.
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

  const error = form.errors.number;

  return (
    <FormSection
      title={title}
      icon={icon}
      aside={
        // Все слоты заняты — бейдж оранжевый, почему нельзя выдать ещё — в подсказке.
        <Tooltip label={texts.limitHint} disabled={!full} multiline maw={280} withArrow>
          <Badge color={full ? 'orange' : 'gray'} variant="light" style={{ flex: 'none' }}>
            {UI_MESSAGES.personaIdentifiers.counter(items.length, limit)}
          </Badge>
        </Tooltip>
      }
    >
      <div className="rx-slots">
        {items.map((item, index) => (
          <div key={item.id} className="rx-slot" data-filled>
            <span className="rx-slot-index">{index + 1}</span>
            {/* Пометки под номером, а не рядом: номер карты бывает в 18 цифр, и дата справа обрезалась. */}
            <div className="rx-slot-main">
              <Text size="sm" fw={600} ff="monospace" truncate title={item.number}>
                {item.number}
              </Text>
              <Text size="xs" c="dimmed" truncate>
                {item.details.join(' · ')}
              </Text>
            </div>
            {canUpdate && (
              <Tooltip label={texts.revoke} withArrow openDelay={300}>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="md"
                  className="rx-slot-revoke"
                  aria-label={`${texts.revoke} ${item.number}`}
                  onClick={() => setRevoking(item)}
                >
                  <IconX size={16} />
                </ActionIcon>
              </Tooltip>
            )}
          </div>
        ))}

        {withInput && (
          <form
            className="rx-slot"
            data-input
            data-error={error ? true : undefined}
            onSubmit={form.onSubmit((values) => assignMutation.mutate(values), revealFormErrors)}
          >
            <span className="rx-slot-index">
              <IconPlus size={12} />
            </span>
            <TextInput
              variant="unstyled"
              size="sm"
              placeholder={texts.placeholder}
              aria-label={texts.placeholder}
              style={{ flex: 1, minWidth: 0 }}
              spellCheck={false}
              {...form.getInputProps('number')}
              // Текст ошибки — под списком: внутри строки он растянул бы её.
              error={undefined}
            />
            {fillAction?.((number) => form.setFieldValue('number', number))}
            <Button type="submit" variant="light" size="compact-sm" loading={assignMutation.isPending}>
              {UI_MESSAGES.personaIdentifiers.assign}
            </Button>
          </form>
        )}

        {Array.from({ length: freeCount }, (_, index) => (
          <div key={index} className="rx-slot" data-free>
            <span className="rx-slot-index">{items.length + (withInput ? 2 : 1) + index}</span>
            <Text size="sm">{UI_MESSAGES.personaIdentifiers.slotFree}</Text>
          </div>
        ))}
      </div>

      {error && (
        <Text size="xs" c="red" role="alert">
          {error}
        </Text>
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
    </FormSection>
  );
}
