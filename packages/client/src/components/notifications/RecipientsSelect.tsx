import { Badge, Group, MultiSelect, Text } from '@mantine/core';
import { UI_MESSAGES, type NotificationRecipientItem } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, type ReactNode } from 'react';
import { notificationsApi } from '../../api/notifications';
import { queryKeys } from '../../lib/query-keys';

const RECIPIENT_STATUS_COLOR: Record<NotificationRecipientItem['status'], string> = {
  active: 'green',
  pendingConfirm: 'orange',
  pendingLink: 'blue',
  pendingCode: 'blue',
  unlinked: 'gray',
  blocked: 'red',
  left: 'red',
};

export interface RecipientsSelectProps {
  value: string[];
  onChange: (ids: string[]) => void;
  error?: ReactNode;
  label: string;
  placeholder: string;
  /** Получатели самого объекта: их имена видны, даже пока справочник грузится. */
  own: readonly { id: string; name: string; status: NotificationRecipientItem['status'] }[];
}

/**
 * Получатели правила или рассылки (шаги 165, 167): бейдж статуса в опции;
 * выбрана группа — подсказка, что сообщения увидят все.
 */
export function RecipientsSelect({ value, onChange, error, label, placeholder, own }: RecipientsSelectProps) {
  const recipients = useQuery({ queryKey: queryKeys.notifications.recipients, queryFn: notificationsApi.recipients });
  const byId = useMemo(() => {
    const map = new Map<string, { name: string; status: NotificationRecipientItem['status']; group: boolean }>();
    for (const recipient of own) map.set(recipient.id, { name: recipient.name, status: recipient.status, group: false });
    for (const recipient of recipients.data ?? []) {
      map.set(recipient.id, { name: recipient.name, status: recipient.status, group: recipient.telegramKind === 'group' });
    }
    return map;
  }, [recipients.data, own]);
  const hasGroup = value.some((id) => byId.get(id)?.group);

  return (
    <MultiSelect
      aria-label={label}
      placeholder={value.length ? undefined : placeholder}
      data={[...byId.entries()].map(([id, recipient]) => ({ value: id, label: recipient.name }))}
      searchable
      description={hasGroup ? UI_MESSAGES.notifications.rules.groupHint : undefined}
      inputWrapperOrder={['label', 'input', 'description', 'error']}
      renderOption={({ option }) => {
        const recipient = byId.get(option.value);
        return (
          <Group gap="xs" justify="space-between" wrap="nowrap" w="100%">
            <Text size="sm">{option.label}</Text>
            {recipient && (
              <Badge size="sm" color={RECIPIENT_STATUS_COLOR[recipient.status]} miw="max-content">
                {UI_MESSAGES.notifications.rules.recipientStatus(recipient.status)}
              </Badge>
            )}
          </Group>
        );
      }}
      value={value}
      onChange={onChange}
      error={error}
    />
  );
}
