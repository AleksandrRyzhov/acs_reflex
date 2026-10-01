import { Alert, Button, Group, NumberInput, PasswordInput, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  saveDeviceConnectionSchema,
  type DeviceItem,
  type DeviceScheme,
  type SaveDeviceConnectionDto,
} from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { devicesApi } from '../../api/devices';
import { applyServerFieldErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

export interface DeviceConnectionFormProps {
  device: DeviceItem;
  /** Сразу после сохранения — проверка связи: так проверяется и новый пароль (ADR-0012). */
  onSaved: (device: DeviceItem) => void;
}

/**
 * Параметры подключения устройства (шаг 92). Пароль только на запись: поле
 * всегда пустое, пустое при сохранении — «не менять» (если пароль уже задан).
 */
export function DeviceConnectionForm({ device, onSaved }: DeviceConnectionFormProps) {
  const queryClient = useQueryClient();

  const form = useForm<SaveDeviceConnectionDto>({
    initialValues: {
      host: device.host ?? '',
      port: device.port,
      scheme: device.scheme,
      login: device.login ?? 'admin',
      password: '',
      // Направление задаётся в блоке «Параметры» (шаг 122): здесь — прежнее, без
      // изменений. Там же — без проверки связи: менять его не повод входить в терминал.
      direction: device.direction,
    },
    validate: zodFormValidator(saveDeviceConnectionSchema),
  });

  const submit = useMutation({
    mutationFn: (dto: SaveDeviceConnectionDto) => devicesApi.updateConnection(device.id, dto),
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(UI_MESSAGES.devices.connectionSaved);
      onSaved(saved);
    },
    onError: (error) => {
      // Поля (host, password) подсвечиваются, остальное — нотификацией.
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  return (
    <form onSubmit={form.onSubmit((values) => submit.mutate(values))}>
      <Stack gap="md">
        <Group grow align="flex-start">
          <TextInput
            label={UI_MESSAGES.devices.host}
            placeholder={UI_MESSAGES.devices.hostPlaceholder}
            data-autofocus
            {...form.getInputProps('host')}
          />
          <NumberInput
            label={UI_MESSAGES.devices.port}
            placeholder={UI_MESSAGES.devices.portPlaceholder}
            min={1}
            max={65535}
            allowDecimal={false}
            allowNegative={false}
            hideControls
            value={form.values.port ?? ''}
            onChange={(value) => form.setFieldValue('port', typeof value === 'number' ? value : null)}
            error={form.errors.port}
          />
        </Group>

        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {UI_MESSAGES.devices.scheme}
          </Text>
          <SegmentedControl
            data={[
              { value: 'https', label: UI_MESSAGES.devices.schemeHttps },
              { value: 'http', label: UI_MESSAGES.devices.schemeHttp },
            ]}
            value={form.values.scheme}
            onChange={(value) => form.setFieldValue('scheme', value as DeviceScheme)}
          />
        </Stack>
        {form.values.scheme === 'http' && (
          <Alert color="yellow" variant="light">
            {UI_MESSAGES.devices.schemeHttpHint}
          </Alert>
        )}

        <Group grow align="flex-start">
          <TextInput label={UI_MESSAGES.devices.login} autoComplete="off" {...form.getInputProps('login')} />
          <PasswordInput
            label={UI_MESSAGES.devices.password}
            placeholder={device.hasPassword ? UI_MESSAGES.devices.passwordKeepPlaceholder : undefined}
            // Пароль терминала, а не оператора: браузер не должен ни подставлять, ни запоминать его.
            autoComplete="new-password"
            {...form.getInputProps('password')}
          />
        </Group>

        <Group justify="flex-end" mt="xs">
          <Button type="submit" loading={submit.isPending}>
            {UI_MESSAGES.common.save}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
