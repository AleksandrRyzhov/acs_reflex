import { Badge, Group, MultiSelect, Text } from '@mantine/core';
import { UI_MESSAGES, type NotificationChannel, type NotificationRecipientItem } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, type ReactNode } from 'react';
import { notificationsApi } from '../../api/notifications';
import { queryKeys } from '../../lib/query-keys';
import { ChannelIcon } from './ChannelIcon';

const RECIPIENT_STATUS_COLOR: Record<NotificationRecipientItem['status'], string> = {
  active: 'green',
  pendingConfirm: 'orange',
  pendingLink: 'blue',
  pendingCode: 'blue',
  unlinked: 'gray',
  blocked: 'red',
  left: 'red',
};

/** Получатель самого объекта (правила, рассылки) — как его отдаёт сервер. */
export interface OwnRecipient {
  id: string;
  name: string;
  channel: NotificationChannel;
  status: NotificationRecipientItem['status'];
}

interface RecipientEntry {
  name: string;
  channel: NotificationChannel;
  status: NotificationRecipientItem['status'];
  group: boolean;
}

/**
 * Получатели по id: справочник, а пока он грузится (или получателя уже нет в
 * нём) — получатели самого объекта.
 */
export function useRecipientDirectory(own: readonly OwnRecipient[]): ReadonlyMap<string, RecipientEntry> {
  const recipients = useQuery({ queryKey: queryKeys.notifications.recipients, queryFn: notificationsApi.recipients });
  return useMemo(() => {
    const map = new Map<string, RecipientEntry>();
    for (const recipient of own) map.set(recipient.id, { ...recipient, group: false });
    for (const recipient of recipients.data ?? []) {
      map.set(recipient.id, {
        name: recipient.name,
        channel: recipient.channel,
        status: recipient.status,
        group: recipient.telegramKind === 'group',
      });
    }
    return map;
  }, [recipients.data, own]);
}

/** Есть ли среди выбранных получатели-почта (шаг 171): блок «Письма», подпись про PDF. */
export function hasEmailRecipient(directory: ReadonlyMap<string, RecipientEntry>, ids: readonly string[]): boolean {
  return ids.some((id) => directory.get(id)?.channel === 'email');
}

export interface RecipientsSelectProps {
  value: string[];
  onChange: (ids: string[]) => void;
  error?: ReactNode;
  label: string;
  placeholder: string;
  /** Получатели самого объекта: их имена видны, даже пока справочник грузится. */
  own: readonly OwnRecipient[];
  /** Подпись под полем, кроме подсказки о группе (шаг 171 — «Почтой придёт PDF вложением»). */
  hint?: string | null;
}

/**
 * Получатели правила или рассылки (шаги 165, 167, 171): иконка канала и бейдж
 * статуса в опции; выбрана группа — подсказка, что сообщения увидят все.
 */
export function RecipientsSelect({ value, onChange, error, label, placeholder, own, hint }: RecipientsSelectProps) {
  const byId = useRecipientDirectory(own);
  const hasGroup = value.some((id) => byId.get(id)?.group);
  const description = [hasGroup ? UI_MESSAGES.notifications.rules.groupHint : null, hint ?? null].filter(Boolean).join('. ');

  return (
    <MultiSelect
      aria-label={label}
      placeholder={value.length ? undefined : placeholder}
      data={[...byId.entries()].map(([id, recipient]) => ({ value: id, label: recipient.name }))}
      searchable
      description={description || undefined}
      inputWrapperOrder={['label', 'input', 'description', 'error']}
      renderOption={({ option }) => {
        const recipient = byId.get(option.value);
        return (
          <Group gap="xs" justify="space-between" wrap="nowrap" w="100%">
            <Group gap={6} wrap="nowrap">
              {recipient && <ChannelIcon channel={recipient.channel} size={14} />}
              <Text size="sm">{option.label}</Text>
            </Group>
            {recipient && (
              <Badge size="sm" color={RECIPIENT_STATUS_COLOR[recipient.status]} miw="max-content">
                {UI_MESSAGES.notifications.rules.recipientStatus(recipient.status, recipient.channel)}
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
