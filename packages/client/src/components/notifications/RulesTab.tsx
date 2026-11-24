import { Alert, Anchor, Badge, Button, Center, Group, Loader, Menu, Stack, Switch, Table, Text, Tooltip } from '@mantine/core';
import {
  NOTIFICATION_MESSAGES,
  UI_MESSAGES,
  type NotificationRuleItem,
  type MailSettingsView,
  type TelegramBotView,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { notificationsApi } from '../../api/notifications';
import { useFeatures } from '../../hooks/useFeature';
import { usePermission, usePermissions } from '../../hooks/usePermission';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { EmptyBlock } from '../common/EmptyBlock';
import { GatedButton } from '../common/GatedButton';
import { IconBell, IconChevronDown } from '../icons';
import { isBotReady, isMailReady } from './bot-readiness';
import { NotificationRuleDrawer, type RuleDrawerTarget } from './NotificationRuleDrawer';
import { templatePermissions, visibleRuleTemplates, type RuleTemplate } from './rule-templates';
import { useOpenFromSearch } from './use-open-from-search';

const T = UI_MESSAGES.notifications.rules;

/** Вкладка «Правила» раздела «Рассылки» (шаг 165): о чём и кому сообщать. */
export function RulesTab({ bot, mail }: { bot: TelegramBotView; mail: MailSettingsView }) {
  const queryClient = useQueryClient();
  const rules = useQuery({ queryKey: queryKeys.notifications.rules, queryFn: notificationsApi.rules });
  const recipients = useQuery({ queryKey: queryKeys.notifications.recipients, queryFn: notificationsApi.recipients });

  const [drawer, setDrawer] = useState<RuleDrawerTarget | null>(null);
  const [deleting, setDeleting] = useState<NotificationRuleItem | null>(null);
  useOpenFromSearch(
    rules.data,
    useCallback((rule: NotificationRuleItem) => setDrawer({ mode: 'edit', rule }), []),
  );

  const remove = useMutation({
    mutationFn: (id: string) => notificationsApi.removeRule(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.rules });
      notify.success(T.deleted);
      setDeleting(null);
    },
  });

  const createButtons = (
    <Group gap="xs" justify="center" wrap="wrap">
      <TemplateMenu onPick={(template) => setDrawer({ mode: 'template', template })} />
      <GatedButton permission="notifications.manage" onClick={() => setDrawer({ mode: 'create' })}>
        {T.create}
      </GatedButton>
    </Group>
  );
  const noActiveRecipients = recipients.isSuccess && !recipients.data.some((recipient) => recipient.status === 'active');

  return (
    <Stack gap="md">
      <Group justify="flex-end">{createButtons}</Group>

      {!isBotReady(bot) && !isMailReady(mail) ? (
        <Alert color="orange">
          <Group gap="xs" wrap="wrap">
            <Text size="sm">{T.botNotReady}</Text>
            <Anchor size="sm" renderRoot={(props) => <Link {...props} to="/notifications" search={{ tab: 'bot' }} />}>
              {T.botNotReadyLink}
            </Anchor>
          </Group>
        </Alert>
      ) : (
        noActiveRecipients && (
          <Alert color="orange">
            <Group gap="xs" wrap="wrap">
              <Text size="sm">{T.noActiveRecipients}</Text>
              <Anchor
                size="sm"
                renderRoot={(props) => <Link {...props} to="/notifications" search={{ tab: 'recipients' }} />}
              >
                {T.noActiveRecipientsLink}
              </Anchor>
            </Group>
          </Alert>
        )
      )}

      {rules.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {rules.isError && (
        <Alert color="red" title={rules.error.message}>
          <Button variant="default" size="xs" onClick={() => void rules.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {rules.isSuccess && rules.data.length === 0 && (
        <EmptyBlock icon={<IconBell size={22} />} title={T.empty} description={T.emptyHint} action={createButtons} />
      )}

      {rules.isSuccess && rules.data.length > 0 && (
        <Table.ScrollContainer minWidth={900} type="native">
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{T.columnName}</Table.Th>
                <Table.Th>{T.columnWhat}</Table.Th>
                <Table.Th>{T.columnWho}</Table.Th>
                <Table.Th>{T.columnWhen}</Table.Th>
                <Table.Th>{T.columnEnabled}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rules.data.map((rule) => (
                <RuleRow
                  key={rule.id}
                  rule={rule}
                  onEdit={() => setDrawer({ mode: 'edit', rule })}
                  onDelete={() => setDeleting(rule)}
                />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      <NotificationRuleDrawer target={drawer} onClose={() => setDrawer(null)} />
      <ConfirmModal
        opened={deleting !== null}
        title={T.confirmDeleteTitle}
        message={deleting ? T.confirmDeleteMessage(deleting.name) : ''}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

interface RuleRowProps {
  rule: NotificationRuleItem;
  onEdit: () => void;
  onDelete: () => void;
}

function RuleRow({ rule, onEdit, onDelete }: RuleRowProps) {
  const queryClient = useQueryClient();
  const canManage = usePermission('notifications.manage');

  // Не оптимистично: переключатель меняется только после ответа сервера (права на события правила).
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => notificationsApi.setRuleEnabled(rule.id, enabled),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.notifications.rules });
      notify.success(T.toggled(saved.enabled));
    },
  });

  const shownTriggers = rule.triggers.slice(0, 3);
  const shownRecipients = rule.recipients.slice(0, 2);

  return (
    <Table.Tr>
      <Table.Td>
        <Text size="sm" fw={500} c={rule.enabled ? undefined : 'dimmed'}>
          {rule.name}
        </Text>
      </Table.Td>
      <Table.Td>
        <Group gap={4} wrap="wrap" maw={340}>
          {shownTriggers.map((trigger) => (
            <Badge key={trigger} color="gray" miw="max-content">
              {NOTIFICATION_MESSAGES.triggers[trigger].title}
            </Badge>
          ))}
          {rule.triggers.length > shownTriggers.length && (
            <Tooltip
              label={rule.triggers
                .slice(3)
                .map((trigger) => NOTIFICATION_MESSAGES.triggers[trigger].title)
                .join(', ')}
            >
              <Badge color="gray" variant="outline">
                {T.more(rule.triggers.length - shownTriggers.length)}
              </Badge>
            </Tooltip>
          )}
        </Group>
      </Table.Td>
      <Table.Td>
        <Text size="sm" component="div">
          {shownRecipients.map((recipient, index) => (
            <span key={recipient.id}>
              {index > 0 && ', '}
              {recipient.status === 'active' ? (
                recipient.name
              ) : (
                <Tooltip label={T.recipientStatus(recipient.status)}>
                  <Text span size="sm" c="dimmed">
                    {recipient.name}
                  </Text>
                </Tooltip>
              )}
            </span>
          ))}
          {rule.recipients.length > shownRecipients.length && (
            <Tooltip
              label={rule.recipients
                .slice(2)
                .map((recipient) => recipient.name)
                .join(', ')}
            >
              <Text span size="sm" c="dimmed">
                {' '}
                {T.more(rule.recipients.length - shownRecipients.length)}
              </Text>
            </Tooltip>
          )}
          {rule.recipients.length === 0 && UI_MESSAGES.common.emptyValue}
        </Text>
      </Table.Td>
      <Table.Td>
        <Text size="sm">{rule.activeSchedule?.name ?? T.always}</Text>
      </Table.Td>
      <Table.Td>
        <Switch
          checked={rule.enabled}
          disabled={!canManage || toggle.isPending}
          aria-label={T.enabledLabel(rule.name)}
          onChange={(event) => toggle.mutate(event.currentTarget.checked)}
        />
      </Table.Td>
      <Table.Td>
        <Group gap={4} justify="flex-end" wrap="nowrap">
          <Button size="compact-sm" variant="subtle" onClick={onEdit}>
            {T.edit}
          </Button>
          <GatedButton permission="notifications.manage" size="compact-sm" variant="subtle" color="red" onClick={onDelete}>
            {T.delete}
          </GatedButton>
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

/**
 * «Из шаблона» (шаг 168): шторка правила с названием и событиями, получателей
 * оператор выбирает сам. Шаблон с событием, на которое у оператора нет права, —
 * неактивен: такое правило он не сохранит (ADR-0032, п. 4).
 */
function TemplateMenu({ onPick }: { onPick: (template: RuleTemplate) => void }) {
  const permissions = usePermissions();
  const features = useFeatures();
  if (!permissions.has('notifications.manage')) {
    return (
      <GatedButton permission="notifications.manage" variant="default" rightSection={<IconChevronDown size={16} />}>
        {T.fromTemplate}
      </GatedButton>
    );
  }
  return (
    <Menu withinPortal position="bottom-end">
      <Menu.Target>
        <Button variant="default" rightSection={<IconChevronDown size={16} />}>
          {T.fromTemplate}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        {visibleRuleTemplates(features).map((template) => (
          <Menu.Item
            key={template.key}
            disabled={!templatePermissions(template).every((permission) => permissions.has(permission))}
            onClick={() => onPick(template)}
          >
            {T.templates[template.key]}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
