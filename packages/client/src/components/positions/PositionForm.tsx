import { Button, Group, Stack, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, savePositionSchema, type PositionItem, type SavePositionDto } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { positionsApi } from '../../api/positions';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

export interface PositionFormProps {
  /** Отсутствует — форма создания, задано — форма изменения. */
  position?: PositionItem;
  onSuccess: () => void;
}

/** Форма должности — одна и на создание, и на изменение (копия DeviceForm, шаг 45). */
export function PositionForm({ position, onSuccess }: PositionFormProps) {
  const queryClient = useQueryClient();
  const isEdit = position !== undefined;

  const form = useForm<SavePositionDto>({
    initialValues: { name: position?.name ?? '' },
    validate: zodFormValidator(savePositionSchema),
  });

  const submit = useMutation({
    mutationFn: (dto: SavePositionDto) =>
      isEdit ? positionsApi.update(position.id, dto) : positionsApi.create(dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      notify.success(isEdit ? UI_MESSAGES.positions.updated : UI_MESSAGES.positions.created);
      onSuccess();
    },
    onError: (error) => {
      // Свой onError отключает общую нотификацию mutationCache: без полей — показываем сами.
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  return (
    <form onSubmit={form.onSubmit((values) => submit.mutate(values), revealFormErrors)}>
      <Stack gap="md">
        <TextInput
          label={UI_MESSAGES.positions.name}
          data-autofocus
          {...form.getInputProps('name')}
        />

        <Group justify="flex-end" mt="xs">
          <Button type="submit" loading={submit.isPending}>
            {UI_MESSAGES.common.save}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
