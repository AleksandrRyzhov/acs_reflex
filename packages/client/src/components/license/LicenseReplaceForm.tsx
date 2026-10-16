import { Button, Stack, Text, Textarea } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, type ReplaceLicenseDto, replaceLicenseSchema } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../../api/client';
import { useActivationStatus } from '../../hooks/useActivationStatus';
import { notify } from '../../lib/notify';
import { HardwareCodeCard } from './HardwareCodeCard';
import { revealFormErrors } from '../../lib/forms';

export interface LicenseReplaceFormProps {
  onSuccess?: () => void;
}

/**
 * Замена лицензионного ключа (ADR-0027): код оборудования для поставщика и
 * поле нового ключа. На странице активации (лицензия не подходит, а
 * администратора нет) и в окне из баннеров «замена оборудования» и
 * «ограниченный режим». Данные и учётные записи при замене остаются.
 */
export function LicenseReplaceForm({ onSuccess }: LicenseReplaceFormProps) {
  const queryClient = useQueryClient();
  const status = useActivationStatus();

  const form = useForm<ReplaceLicenseDto>({
    initialValues: { licenseKey: '' },
    validate: (values) => {
      const result = replaceLicenseSchema.safeParse(values);
      if (result.success) return {};
      const errors: Record<string, string> = {};
      for (const issue of result.error.issues) {
        errors[issue.path.join('.')] ??= issue.message;
      }
      return errors;
    },
  });

  const replace = useMutation({
    mutationFn: (values: ReplaceLicenseDto) => api.post<void>('/activation/replace', values),
    onSuccess: async () => {
      // Ограниченный режим снят — перечитывается всё, что сервер раньше
      // отклонял, вместе с состоянием активации (ACTIVATION_STATUS_KEY).
      await queryClient.invalidateQueries();
      notify.success(UI_MESSAGES.license.replaced);
      form.reset();
      onSuccess?.();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.fieldErrors) {
        form.setErrors(error.fieldErrors);
        return;
      }
      notify.error(error);
    },
  });

  const hwid = status.data?.hwid;

  return (
    <Stack gap="md">
      {hwid && <HardwareCodeCard code={hwid.display} />}
      <form onSubmit={form.onSubmit((values) => replace.mutate(values), revealFormErrors)}>
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {UI_MESSAGES.license.replaceHint}
          </Text>
          <Textarea
            label={UI_MESSAGES.activation.licenseKeyTitle}
            placeholder="eyJ2IjoxLCJpZCI6IkxJQy0yMDI2..."
            description={UI_MESSAGES.activation.licenseKeyHint}
            autosize
            minRows={3}
            maxRows={6}
            ff="monospace"
            styles={{ input: { fontSize: 12 } }}
            {...form.getInputProps('licenseKey')}
          />
          <Button type="submit" loading={replace.isPending}>
            {UI_MESSAGES.license.replaceSubmit}
          </Button>
        </Stack>
      </form>
    </Stack>
  );
}
