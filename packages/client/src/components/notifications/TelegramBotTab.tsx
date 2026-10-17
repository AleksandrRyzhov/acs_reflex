import { Alert, Badge, Button, Group, List, PasswordInput, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, saveTelegramBotSchema, type SaveTelegramBotDto, type TelegramBotView } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { notificationsApi } from '../../api/notifications';
import { usePermission } from '../../hooks/usePermission';
import { applyServerFieldErrors, revealFormErrors } from '../../lib/forms';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { GatedButton } from '../common/GatedButton';
import { SectionCard } from '../common/SectionCard';
import { IconInfoCircle, IconTelegram } from '../icons';
import { ChannelDeliveryState } from './ChannelDeliveryState';

const T = UI_MESSAGES.notifications.bot;

interface BotFormValues {
  token: string;
  useProxy: boolean;
  proxyUrl: string;
  enabled: boolean;
}

/**
 * Значения формы → тело `PUT /telegram/bot`. Сохранённые токен и адрес прокси
 * клиенту не отдаются: пустое поле при заданном значении — «не менять»
 * (поле не передаётся), выключенный прокси — `null`.
 */
function toDto(values: BotFormValues, bot: TelegramBotView): SaveTelegramBotDto {
  const token = values.token.trim();
  const proxyUrl = values.proxyUrl.trim();
  return {
    ...(token ? { token } : {}),
    ...(!values.useProxy ? { proxyUrl: null } : proxyUrl || !bot.proxyConfigured ? { proxyUrl } : {}),
    enabled: values.enabled,
  };
}

/** Статус бота бейджем справа в шапке карточки. */
export function TelegramBotStatusBadge({ bot }: { bot: TelegramBotView }) {
  switch (bot.status) {
    case 'ok':
      return (
        <Badge color="green" variant="dot">
          {T.statusOk(bot.botUsername)}
        </Badge>
      );
    case 'error':
      return <Badge color="red">{T.statusError(T.errorReason(bot.lastErrorCode))}</Badge>;
    case 'keyMismatch':
      return <Badge color="orange">{T.statusKeyMismatch}</Badge>;
    case 'off':
      return <Badge color="gray">{T.statusOff}</Badge>;
  }
}

/** Вкладка «Бот» раздела «Рассылки» (шаг 161): токен, прокси, включение, проверка связи. */
export function TelegramBotTab({ bot }: { bot: TelegramBotView }) {
  const queryClient = useQueryClient();
  const canManage = usePermission('notifications.manage');

  const form = useForm<BotFormValues>({
    initialValues: { token: '', useProxy: bot.proxyConfigured, proxyUrl: '', enabled: bot.enabled },
    validate: (values) => {
      const result = saveTelegramBotSchema.safeParse(toDto(values, bot));
      if (result.success) return {};
      const errors: Record<string, string> = {};
      for (const issue of result.error.issues) errors[issue.path.join('.')] ??= issue.message;
      return errors;
    },
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all });
  };

  const save = useMutation({
    mutationFn: (dto: SaveTelegramBotDto) => notificationsApi.saveBot(dto),
    onSuccess: (view) => {
      refresh();
      notify.success(T.saved);
      // Токен и адрес больше не показываются: поля снова пустые, переключатели — как сохранено.
      form.setValues({ token: '', proxyUrl: '', useProxy: view.proxyConfigured, enabled: view.enabled });
      form.resetDirty();
    },
    onError: (error) => {
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  const check = useMutation({
    mutationFn: () => notificationsApi.checkBot(),
    onSuccess: (view) => {
      refresh();
      if (view.status === 'ok') notify.success(T.checkOk);
      else notify.error(new Error(T.checkFailed(T.errorReason(view.lastErrorCode))));
    },
  });

  return (
    <Stack gap="lg" maw={720}>
      <SectionCard title={T.cardTitle} icon={<IconTelegram size={16} />} aside={<TelegramBotStatusBadge bot={bot} />}>
        <form onSubmit={form.onSubmit((values) => save.mutate(toDto(values, bot)), revealFormErrors)}>
          <Stack gap="md">
            {bot.lastOkAt && (
              <Text size="sm" c="dimmed">
                {T.lastOkAt(formatDateTime(bot.lastOkAt))}
              </Text>
            )}

            <Stack gap={4}>
              {bot.configured && (
                <Text size="sm" fw={500}>
                  {T.tokenSet}
                </Text>
              )}
              <PasswordInput
                label={bot.configured ? T.tokenReplace : T.token}
                description={bot.configured ? T.tokenReplaceHint : T.tokenHint}
                inputWrapperOrder={['label', 'input', 'description', 'error']}
                autoComplete="off"
                disabled={!canManage}
                {...form.getInputProps('token')}
              />
            </Stack>

            <Switch
              label={T.useProxy}
              description={T.proxyHint}
              disabled={!canManage}
              {...form.getInputProps('useProxy', { type: 'checkbox' })}
            />
            {form.values.useProxy && (
              <TextInput
                label={T.proxyUrl}
                placeholder={T.proxyPlaceholder}
                description={bot.proxyConfigured ? T.proxySetHint : undefined}
                inputWrapperOrder={['label', 'input', 'description', 'error']}
                autoComplete="off"
                disabled={!canManage}
                {...form.getInputProps('proxyUrl')}
              />
            )}

            <Switch label={T.enabled} disabled={!canManage} {...form.getInputProps('enabled', { type: 'checkbox' })} />

            <Group gap="sm">
              <GatedButton permission="notifications.manage" type="submit" loading={save.isPending}>
                {UI_MESSAGES.common.save}
              </GatedButton>
              <GatedButton
                permission="notifications.manage"
                variant="default"
                disabled={!bot.configured}
                loading={check.isPending}
                onClick={() => check.mutate()}
              >
                {T.check}
              </GatedButton>
            </Group>
          </Stack>
        </form>
        <ChannelDeliveryState channel="telegram" />
      </SectionCard>

      <Alert variant="light" color="gray" icon={<IconInfoCircle size={18} />} title={T.howToTitle}>
        <List type="ordered" size="sm" spacing={4}>
          {T.howToSteps.map((step) => (
            <List.Item key={step}>{step}</List.Item>
          ))}
        </List>
      </Alert>
    </Stack>
  );
}

/** Подсказка с кнопкой «Повторить», если настройки бота не загрузились. */
export function BotLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <Alert color="red" title={UI_MESSAGES.common.noConnection}>
      <Button variant="default" size="xs" onClick={onRetry}>
        {UI_MESSAGES.common.retry}
      </Button>
    </Alert>
  );
}
