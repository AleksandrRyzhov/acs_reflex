import { Button, Group, Stack, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  renameDepartmentSchema,
  type DepartmentItem,
  type RenameDepartmentDto,
} from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { departmentsApi } from '../../api/departments';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

export interface DepartmentFormProps {
  /** Задано — переименование существующего узла. */
  department?: DepartmentItem;
  /** Родитель нового узла (`null` — верхний уровень). Не используется при переименовании. */
  parentId?: string | null;
  onSuccess: () => void;
}

/** Форма подразделения: создание (верхний уровень или вложенное) и переименование (шаг 50). */
export function DepartmentForm({ department, parentId = null, onSuccess }: DepartmentFormProps) {
  const queryClient = useQueryClient();
  const isEdit = department !== undefined;

  const form = useForm<RenameDepartmentDto>({
    initialValues: { name: department?.name ?? '' },
    validate: zodFormValidator(renameDepartmentSchema),
  });

  const submit = useMutation({
    mutationFn: (dto: RenameDepartmentDto) =>
      isEdit ? departmentsApi.rename(department.id, dto) : departmentsApi.create({ ...dto, parentId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.departments.all });
      notify.success(isEdit ? UI_MESSAGES.departments.updated : UI_MESSAGES.departments.created);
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
          label={UI_MESSAGES.departments.name}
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
