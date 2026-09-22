import { Button, Group, Stack, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, saveDeviceSchema, type DeviceItem, type SaveDeviceDto } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { devicesApi } from '../../api/devices';
import { applyServerFieldErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

export interface DeviceFormProps {
  /** Отсутствует — форма создания, задано — форма изменения. */
  device?: DeviceItem;
  onSuccess: () => void;
}

/** Форма устройства — одна и на создание, и на изменение (эталон шага 45). */
export function DeviceForm({ device, onSuccess }: DeviceFormProps) {
  const queryClient = useQueryClient();
  const isEdit = device !== undefined;

  const form = useForm<SaveDeviceDto>({
    initialValues: { name: device?.name ?? '' },
    validate: zodFormValidator(saveDeviceSchema),
  });

  const submit = useMutation({
    mutationFn: (dto: SaveDeviceDto) =>
      isEdit ? devicesApi.update(device.id, dto) : devicesApi.create(dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(isEdit ? UI_MESSAGES.devices.updated : UI_MESSAGES.devices.created);
      onSuccess();
    },
    onError: (error) => {
      applyServerFieldErrors(form, error);
      // Остальное показывается автоматически через mutationCache.
    },
  });

  return (
    <form onSubmit={form.onSubmit((values) => submit.mutate(values))}>
      <Stack gap="md">
        <TextInput
          label={UI_MESSAGES.devices.name}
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
