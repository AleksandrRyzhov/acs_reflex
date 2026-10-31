import { Button, Checkbox, Group, Modal, PasswordInput, Stack, Text, TextInput, type ButtonProps } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, copyDeviceSchema, type CopyDeviceDto, type DeviceItem } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { devicesApi } from '../../api/devices';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { GatedButton } from '../common/GatedButton';
import { catalogModelLabelOf } from './DeviceModelSelect';
import { DeviceProbePanel } from './DeviceProbePanel';
import { useDeviceProbe } from './useDeviceProbe';

const T = UI_MESSAGES.devices;

/**
 * Кнопка «Копировать» с окном копии — в строке списка и в карточке устройства.
 * Готовая копия открывается на своей странице: там её принимают.
 */
export function DeviceCopyButton({ source, children, ...buttonProps }: ButtonProps & { source: DeviceItem; children: ReactNode }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <GatedButton permission="devices.manage" {...buttonProps} onClick={() => setOpen(true)}>
        {children}
      </GatedButton>
      <Modal opened={open} onClose={() => setOpen(false)} title={T.copyTitle(source.name)}>
        {open && (
          <DeviceCopyForm
            source={source}
            onCopied={(copied) => {
              setOpen(false);
              void navigate({ to: '/devices/$deviceId', params: { deviceId: copied.id } });
            }}
          />
        )}
      </Modal>
    </>
  );
}

interface DeviceCopyFormProps {
  source: DeviceItem;
  /** Копия создана и связь проверена — дальше принятие на странице устройства. */
  onCopied: (device: DeviceItem) => void;
}

/**
 * Копия устройства: оператор задаёт название, адрес и, если он другой,
 * пароль; остальное, логин тоже, сервер берёт у образца (copyDeviceSchema).
 * Затем, как при создании, — проверка связи: оператор подтверждает сертификат
 * нового терминала и сразу узнаёт о неверном пароле (ADR-0012).
 */
function DeviceCopyForm({ source, onCopied }: DeviceCopyFormProps) {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState<DeviceItem | null>(null);

  const probe = useDeviceProbe({
    onConnected: () => {
      notify.success(T.probeConnected);
      if (copied) onCopied(copied);
    },
  });

  const form = useForm<CopyDeviceDto>({
    initialValues: { name: '', host: '', password: '', accessGroups: true },
    validate: zodFormValidator(copyDeviceSchema),
  });

  const submit = useMutation({
    mutationFn: (values: CopyDeviceDto) => devicesApi.copy(source.id, values),
    onSuccess: (device) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(T.copied);
      setCopied(device);
      // Копия создаётся включённой, даже если образец выключен, — связь проверяем сразу.
      probe.mutate({ deviceId: device.id });
    },
    onError: (error) => {
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  if (copied) return <DeviceProbePanel deviceId={copied.id} probe={probe} />;

  return (
    <form onSubmit={form.onSubmit((values) => submit.mutate(values), revealFormErrors)}>
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {T.copyIntro}
        </Text>
        {/* Модель — образца: копия заводится той же моделью, выбора нет. */}
        <Stack gap={2}>
          <Text size="xs" c="dimmed">
            {T.catalog.modelLabel}
          </Text>
          <Text size="sm">{catalogModelLabelOf(source.catalogModel) ?? T.catalog.unknownModel}</Text>
        </Stack>
        <TextInput label={T.name} data-autofocus {...form.getInputProps('name')} />
        <TextInput label={T.host} placeholder={T.hostPlaceholder} {...form.getInputProps('host')} />
        <PasswordInput
          label={T.password}
          description={source.hasPassword ? T.copyPasswordHint(source.name) : undefined}
          inputWrapperOrder={['label', 'input', 'description']}
          // Пароль терминала, а не оператора: браузер не должен ни подставлять, ни запоминать его.
          autoComplete="new-password"
          {...form.getInputProps('password')}
        />
        {source.placement !== null && (
          <Checkbox
            label={T.copyAccessGroups}
            {...form.getInputProps('accessGroups', { type: 'checkbox' })}
          />
        )}
        <Group justify="flex-end" mt="xs">
          <Button type="submit" loading={submit.isPending}>
            {T.copy}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
