import { Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, directoryNameSchema, type ReportPreset } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

const T = UI_MESSAGES.reports.presets;

const nameSchema = z.object({ name: directoryNameSchema });

export interface PresetNameModalProps {
  opened: boolean;
  title: string;
  /** Подсказка под полем — только при сохранении нового. */
  hint?: string;
  initialName: string;
  /** Сохранение с введённым именем: `POST` или `PUT` набора. */
  save: (name: string) => Promise<ReportPreset>;
  successMessage: (preset: ReportPreset) => string;
  onSaved?: (preset: ReportPreset) => void;
  onClose: () => void;
}

/**
 * Имя сохранённого отчёта (шаг 147): сохранение, «как новый» и
 * переименование. Занятое имя подсвечивает поле (`fieldErrors.name`).
 */
export function PresetNameModal(props: PresetNameModalProps) {
  return (
    <Modal opened={props.opened} onClose={props.onClose} title={props.title}>
      {/* Форма монтируется заново на каждое открытие — с исходным именем. */}
      {props.opened && <PresetNameForm {...props} />}
    </Modal>
  );
}

function PresetNameForm({ hint, initialName, save, successMessage, onSaved, onClose }: PresetNameModalProps) {
  const queryClient = useQueryClient();
  const form = useForm({ initialValues: { name: initialName }, validate: zodFormValidator(nameSchema) });

  const mutation = useMutation({
    mutationFn: (name: string) => save(name),
    onSuccess: (preset) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.reportPresets.all });
      notify.success(successMessage(preset));
      onClose();
      onSaved?.(preset);
    },
    onError: (error) => {
      // Свой onError отключает общую нотификацию mutationCache: без полей — показываем сами.
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  return (
    <form onSubmit={form.onSubmit((values) => mutation.mutate(values.name.trim()), revealFormErrors)}>
      <Stack gap="md">
        {hint && (
          <Text size="sm" c="dimmed">
            {hint}
          </Text>
        )}
        <TextInput label={T.name} placeholder={T.namePlaceholder} data-autofocus maxLength={100} {...form.getInputProps('name')} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {UI_MESSAGES.common.cancel}
          </Button>
          <Button type="submit" loading={mutation.isPending}>
            {UI_MESSAGES.common.save}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
