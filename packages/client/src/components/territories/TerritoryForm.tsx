import { Button, Group, Stack, Textarea, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, saveTerritorySchema, type SaveTerritoryDto, type TerritoryItem } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { territoriesApi } from '../../api/territories';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

const T = UI_MESSAGES.territories;

/** Предел описания — как в `saveTerritorySchema`. */
const DESCRIPTION_MAX_LENGTH = 500;

export interface TerritoryFormProps {
  /** Отсутствует — форма создания, задано — изменение. */
  territory?: TerritoryItem;
  onSuccess: (saved: TerritoryItem) => void;
}

/** Форма зоны — одна на создание и изменение (по образцу PositionForm). */
export function TerritoryForm({ territory, onSuccess }: TerritoryFormProps) {
  const queryClient = useQueryClient();
  const isEdit = territory !== undefined;

  const form = useForm<SaveTerritoryDto>({
    initialValues: { name: territory?.name ?? '', description: territory?.description ?? '' },
    validate: zodFormValidator(saveTerritorySchema),
  });

  const submit = useMutation({
    mutationFn: (dto: SaveTerritoryDto) => (isEdit ? territoriesApi.update(territory.id, dto) : territoriesApi.create(dto)),
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.territories.all });
      notify.success(isEdit ? T.updated : T.created);
      onSuccess(saved);
    },
    onError: (error) => {
      // Свой onError отключает общую нотификацию mutationCache, поэтому остальное — вручную.
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  return (
    <form onSubmit={form.onSubmit((values) => submit.mutate(values), revealFormErrors)}>
      <Stack gap="md">
        <TextInput label={T.name} placeholder={T.namePlaceholder} data-autofocus {...form.getInputProps('name')} />
        <Textarea
          label={T.zoneDescription}
          autosize
          minRows={2}
          maxRows={6}
          maxLength={DESCRIPTION_MAX_LENGTH}
          description={T.descriptionCounter((form.values.description ?? '').length, DESCRIPTION_MAX_LENGTH)}
          inputWrapperOrder={['label', 'input', 'description', 'error']}
          {...form.getInputProps('description')}
          value={form.values.description ?? ''}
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
