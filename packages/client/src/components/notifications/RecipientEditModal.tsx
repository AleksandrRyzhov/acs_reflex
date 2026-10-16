import { Button, Group, Modal, Select, Stack, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  saveNotificationRecipientSchema,
  type NotificationRecipientItem,
  type SaveNotificationRecipientDto,
} from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { notificationsApi } from '../../api/notifications';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { useOperatorOptions } from './useOperatorOptions';

const T = UI_MESSAGES.notifications;

export interface RecipientEditModalProps {
  recipient: NotificationRecipientItem | null;
  onClose: () => void;
}

/** «Изменить получателя»: имя и отметка оператора. Канал и чат здесь не меняются — для этого «Новая ссылка». */
export function RecipientEditModal({ recipient, onClose }: RecipientEditModalProps) {
  return (
    <Modal opened={recipient !== null} onClose={onClose} title={T.recipients.editTitle}>
      {recipient && <RecipientEditForm recipient={recipient} onDone={onClose} />}
    </Modal>
  );
}

function RecipientEditForm({ recipient, onDone }: { recipient: NotificationRecipientItem; onDone: () => void }) {
  const queryClient = useQueryClient();
  const operators = useOperatorOptions();

  // PUT — полная замена: без выбора оператора (нет users.view) уходит прежняя отметка.
  const form = useForm<SaveNotificationRecipientDto>({
    initialValues: { name: recipient.name, userId: recipient.userId },
    validate: zodFormValidator(saveNotificationRecipientSchema),
  });

  const save = useMutation({
    mutationFn: (dto: SaveNotificationRecipientDto) => notificationsApi.updateRecipient(recipient.id, dto),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });
      notify.success(T.recipients.updated);
      onDone();
    },
    onError: (error) => {
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  return (
    <form onSubmit={form.onSubmit((values) => save.mutate(values), revealFormErrors)}>
      <Stack gap="md">
        <TextInput label={T.linkModal.name} data-autofocus withAsterisk {...form.getInputProps('name')} />
        {operators && (
          <Select
            label={T.linkModal.user}
            description={T.linkModal.userHint}
            placeholder={T.linkModal.userPlaceholder}
            data={operators}
            clearable
            searchable
            inputWrapperOrder={['label', 'input', 'description', 'error']}
            {...form.getInputProps('userId')}
          />
        )}
        <Group justify="flex-end" mt="xs">
          <Button type="submit" loading={save.isPending}>
            {UI_MESSAGES.common.save}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
