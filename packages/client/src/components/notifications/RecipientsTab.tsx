import { ActionIcon, Alert, Badge, Button, Center, Group, Loader, Menu, Stack, Table, Text, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type MailSettingsView, type NotificationRecipientItem, type TelegramBotView } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { notificationsApi } from '../../api/notifications';
import { useNow } from '../../hooks/useNow';
import { usePermission } from '../../hooks/usePermission';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { EmptyBlock } from '../common/EmptyBlock';
import { GatedButton } from '../common/GatedButton';
import { IconDots, IconSend } from '../icons';
import { isBotReady, isMailReady } from './bot-readiness';
import { ChannelIcon } from './ChannelIcon';
import { EmailRecipientModal, type EmailRecipientTarget } from './EmailRecipientSteps';
import { RecipientEditModal } from './RecipientEditModal';
import { RecipientLinkModal, useDecision, type RecipientLinkTarget } from './RecipientLinkModal';

const T = UI_MESSAGES.notifications.recipients;

/** Вкладка «Получатели» раздела «Рассылки» (шаги 161, 171): Telegram и почта. */
export function RecipientsTab({ bot, mail }: { bot: TelegramBotView; mail: MailSettingsView }) {
  const queryClient = useQueryClient();
  const recipients = useQuery({ queryKey: queryKeys.notifications.recipients, queryFn: notificationsApi.recipients });
  const botReady = isBotReady(bot);
  const mailReady = isMailReady(mail);
  // Отсчёт «ещё N мин» у ждущих ссылки — в минутах, секундная точность таблице не нужна.
  const now = useNow(15_000);

  const [linkTarget, setLinkTarget] = useState<RecipientLinkTarget | null>(null);
  const [emailTarget, setEmailTarget] = useState<EmailRecipientTarget | null>(null);
  const [editing, setEditing] = useState<NotificationRecipientItem | null>(null);
  const [deleting, setDeleting] = useState<NotificationRecipientItem | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => notificationsApi.removeRecipient(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });
      notify.success(T.deleted);
      setDeleting(null);
    },
  });

  const addButton = (
    <AddRecipientButton ready={botReady || mailReady} onClick={() => setLinkTarget({ mode: 'create' })} />
  );

  return (
    <Stack gap="md">
      <Group justify="flex-end">{addButton}</Group>

      {recipients.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {recipients.isError && (
        <Alert color="red" title={recipients.error.message}>
          <Button variant="default" size="xs" onClick={() => void recipients.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {recipients.isSuccess && recipients.data.length === 0 && (
        <EmptyBlock icon={<IconSend size={22} />} title={T.empty} description={T.emptyHint} action={addButton} />
      )}

      {recipients.isSuccess && recipients.data.length > 0 && (
        <Table.ScrollContainer minWidth={1000} type="native">
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{T.columnName}</Table.Th>
                <Table.Th>{T.columnChannel}</Table.Th>
                <Table.Th>{T.columnKind}</Table.Th>
                <Table.Th>{T.columnTarget}</Table.Th>
                <Table.Th>{T.columnStatus}</Table.Th>
                <Table.Th>{T.columnOperator}</Table.Th>
                <Table.Th>{T.columnUsage}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {recipients.data.map((recipient) => (
                <RecipientRow
                  key={recipient.id}
                  recipient={recipient}
                  now={now}
                  botReady={botReady}
                  mailReady={mailReady}
                  onEdit={() => setEditing(recipient)}
                  onNewLink={() => setLinkTarget({ mode: 'newLink', recipient })}
                  onChangeEmail={() => setEmailTarget({ mode: 'changeEmail', recipient })}
                  onCodeSent={() => setEmailTarget({ mode: 'code', sent: { recipient, sentAt: Date.now() } })}
                  onDelete={() => setDeleting(recipient)}
                />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      <RecipientLinkModal
        target={linkTarget}
        botReady={botReady}
        mailReady={mailReady}
        onClose={() => setLinkTarget(null)}
      />
      <EmailRecipientModal target={emailTarget} onClose={() => setEmailTarget(null)} />
      <RecipientEditModal recipient={editing} onClose={() => setEditing(null)} />
      <ConfirmModal
        opened={deleting !== null}
        title={T.confirmDeleteTitle}
        message={deleting ? T.confirmDeleteMessage(deleting.name, deleting.ruleCount, deleting.deliveryCount) : ''}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

/**
 * «Добавить получателя»: без права — подсказка о праве; ни бот, ни почта не
 * готовы — «Сначала подключите бота или настройте почту». Один неготовый канал
 * неактивен уже в окне.
 */
function AddRecipientButton({ ready, onClick }: { ready: boolean; onClick: () => void }) {
  const canManage = usePermission('notifications.manage');
  if (canManage && !ready) {
    return (
      <Tooltip label={T.channelRequired}>
        <span>
          <Button disabled data-disabled>
            {T.add}
          </Button>
        </span>
      </Tooltip>
    );
  }
  return (
    <GatedButton permission="notifications.manage" onClick={onClick}>
      {T.add}
    </GatedButton>
  );
}

interface RecipientRowProps {
  recipient: NotificationRecipientItem;
  now: number;
  botReady: boolean;
  mailReady: boolean;
  onEdit: () => void;
  onNewLink: () => void;
  onChangeEmail: () => void;
  /** Новый код отправлен из меню — открыть окно ввода кода. */
  onCodeSent: () => void;
  onDelete: () => void;
}

function RecipientRow({
  recipient,
  now,
  botReady,
  mailReady,
  onEdit,
  onNewLink,
  onChangeEmail,
  onCodeSent,
  onDelete,
}: RecipientRowProps) {
  const queryClient = useQueryClient();
  const canManage = usePermission('notifications.manage');
  const decide = useDecision();
  // Проверка связи (шаг 162): сообщение ставится в очередь, итог — в журнале отправки.
  const sendTest = useMutation({
    mutationFn: () => notificationsApi.testRecipient(recipient.id),
    onSuccess: () => notify.success(T.testQueued),
  });
  const sendCode = useMutation({
    mutationFn: () => notificationsApi.sendEmailCode(recipient.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });
      onCodeSent();
    },
  });
  const isEmail = recipient.channel === 'email';
  const pending = recipient.status === 'pendingConfirm';
  const empty = UI_MESSAGES.common.emptyValue;

  return (
    <Table.Tr className={pending ? 'rx-row-attention' : undefined}>
      <Table.Td>
        <Text size="sm" fw={500}>
          {recipient.name}
        </Text>
      </Table.Td>
      <Table.Td>
        <ChannelIcon channel={recipient.channel} />
      </Table.Td>
      <Table.Td>
        {recipient.telegramKind ? (
          <Badge color="gray" miw="max-content">{recipient.telegramKind === 'group' ? T.kindGroup : T.kindPrivate}</Badge>
        ) : (
          empty
        )}
      </Table.Td>
      <Table.Td>
        {isEmail ? <Text size="sm">{recipient.email ?? empty}</Text> : <TelegramChatCell recipient={recipient} />}
      </Table.Td>
      <Table.Td>
        <RecipientStatusBadge recipient={recipient} now={now} />
      </Table.Td>
      <Table.Td>
        <Text size="sm">{recipient.userName ?? empty}</Text>
      </Table.Td>
      <Table.Td>
        <Text size="sm" c={recipient.ruleCount + recipient.deliveryCount === 0 ? 'dimmed' : undefined}>
          {UI_MESSAGES.notifications.recipientUsage(recipient.ruleCount, recipient.deliveryCount)}
        </Text>
      </Table.Td>
      <Table.Td>
        <Group gap={4} justify="flex-end" wrap="nowrap">
          {pending && (
            <>
              {/* Главное действие строки — filled допустимо внутри строки (шаг 161). */}
              <GatedButton
                permission="notifications.manage"
                size="compact-sm"
                loading={decide.isPending && decide.variables?.action === 'confirm'}
                onClick={() => decide.mutate({ id: recipient.id, action: 'confirm' })}
              >
                {T.confirm}
              </GatedButton>
              <GatedButton
                permission="notifications.manage"
                size="compact-sm"
                variant="subtle"
                color="red"
                loading={decide.isPending && decide.variables?.action === 'reject'}
                onClick={() => decide.mutate({ id: recipient.id, action: 'reject' })}
              >
                {T.reject}
              </GatedButton>
            </>
          )}
          <Menu withinPortal position="bottom-end">
            <Menu.Target>
              <ActionIcon aria-label={UI_MESSAGES.common.actions}>
                <IconDots size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item disabled={!canManage} onClick={onEdit}>
                {T.edit}
              </Menu.Item>
              {isEmail ? (
                <>
                  <Menu.Item disabled={!canManage || !mailReady} onClick={onChangeEmail}>
                    {T.changeEmail}
                  </Menu.Item>
                  {/* Код — только пока адрес не подтверждён или сервер ответил «такого адреса нет». */}
                  <Menu.Item
                    disabled={!canManage || !mailReady || recipient.status === 'active' || sendCode.isPending}
                    onClick={() => sendCode.mutate()}
                  >
                    {T.sendCode}
                  </Menu.Item>
                  <Menu.Item disabled={!canManage || sendTest.isPending} onClick={() => sendTest.mutate()}>
                    {T.sendTestEmail}
                  </Menu.Item>
                </>
              ) : (
                <>
                  <Menu.Item disabled={!canManage || !botReady} onClick={onNewLink}>
                    {T.newLink}
                  </Menu.Item>
                  <Menu.Item disabled={!canManage || sendTest.isPending} onClick={() => sendTest.mutate()}>
                    {T.sendTest}
                  </Menu.Item>
                </>
              )}
              <Menu.Item disabled={!canManage} color="red" onClick={onDelete}>
                {T.delete}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

/** Название чата и @username из Telegram; чата ещё нет — прочерк. */
function TelegramChatCell({ recipient }: { recipient: NotificationRecipientItem }) {
  if (!recipient.telegramTitle && !recipient.telegramUsername) {
    return <Text size="sm">{UI_MESSAGES.common.emptyValue}</Text>;
  }
  return (
    <Stack gap={0} miw={120}>
      {recipient.telegramTitle && <Text size="sm">{recipient.telegramTitle}</Text>}
      {recipient.telegramUsername && (
        <Text size="xs" c="dimmed">
          @{recipient.telegramUsername}
        </Text>
      )}
    </Stack>
  );
}

function RecipientStatusBadge({ recipient, now }: { recipient: NotificationRecipientItem; now: number }) {
  // miw: бейдж в узкой колонке таблицы иначе обрезал бы текст до «ли…».
  const badge = (color: string, label: ReactNode) => (
    <Badge color={color} miw="max-content">
      {label}
    </Badge>
  );
  switch (recipient.status) {
    case 'unlinked':
      return badge('gray', T.statusUnlinked);
    case 'pendingLink': {
      const seconds = recipient.codeExpiresAt ? (new Date(recipient.codeExpiresAt).getTime() - now) / 1000 : 0;
      return badge(seconds > 0 ? 'blue' : 'gray', T.statusPendingLink(seconds));
    }
    case 'pendingConfirm':
      return badge('orange', T.statusPendingConfirm);
    case 'pendingCode':
      return badge('blue', T.statusPendingCode);
    case 'active':
      return (
        <Badge color="green" variant="dot" miw="max-content">
          {T.statusActive}
        </Badge>
      );
    case 'blocked':
      return badge('red', recipient.channel === 'email' ? T.statusEmailGone : T.statusBlocked);
    case 'left':
      return badge('red', recipient.telegramKind === 'group' ? T.statusLeft : T.statusLeftPrivate);
  }
}
