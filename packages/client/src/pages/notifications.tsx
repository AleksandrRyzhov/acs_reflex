import { Center, Indicator, Loader, Stack, Tabs } from '@mantine/core';
import { UI_MESSAGES, type DeliveryChannel } from '@reflex/shared';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { notificationsApi } from '../api/notifications';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { useDeliveryChannels } from '../components/notifications/delivery-channels';
import { DeliveriesTab } from '../components/notifications/DeliveriesTab';
import { DeliveryLogTab } from '../components/notifications/DeliveryLogTab';
import { MailSettingsTab } from '../components/notifications/MailSettingsTab';
import { RecipientsTab } from '../components/notifications/RecipientsTab';
import { RulesTab } from '../components/notifications/RulesTab';
import { BotLoadError, TelegramBotTab } from '../components/notifications/TelegramBotTab';
import { PermissionGate } from '../components/PermissionGate';
import { queryKeys } from '../lib/query-keys';
import type { NotificationTab } from '../routes/notifications';

/**
 * Раздел «Рассылки» (шаги 161, 165, 167, 171): правила, отчёты по расписанию, получатели,
 * журнал отправки, Telegram-бот и почта.
 */
function NotificationsPage() {
  const { tab } = useSearch({ from: '/notifications' });
  const navigate = useNavigate({ from: '/notifications' });
  const bot = useQuery({ queryKey: queryKeys.notifications.bot, queryFn: notificationsApi.bot });
  const mail = useQuery({ queryKey: queryKeys.notifications.mail, queryFn: notificationsApi.mail });
  const channels = useDeliveryChannels();
  const paused = (channel: DeliveryChannel) =>
    channels.data?.some((item) => item.channel === channel && item.state === 'paused') ?? false;

  // Вкладка не выбрана: ни бот, ни почта не настроены — сначала «Бот», иначе «Правила». Решается
  // один раз при открытии: сохранение настроек не должно перебрасывать на другую вкладку.
  const [defaultTab, setDefaultTab] = useState<NotificationTab | null>(null);
  if (defaultTab === null && bot.data && mail.data) {
    setDefaultTab(bot.data.configured || mail.data.configured ? 'rules' : 'bot');
  }
  const active: NotificationTab = tab ?? defaultTab ?? 'rules';

  return (
    <Stack gap="lg">
      <PageHeader title={UI_MESSAGES.notifications.title} description={UI_MESSAGES.notifications.subtitle} />

      {(bot.isPending || mail.isPending) && !bot.isError && !mail.isError && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {(bot.isError || mail.isError) && (
        <BotLoadError
          onRetry={() => {
            if (bot.isError) void bot.refetch();
            if (mail.isError) void mail.refetch();
          }}
        />
      )}

      {bot.isSuccess && mail.isSuccess && (
        <Tabs
          value={active}
          onChange={(value) => void navigate({ search: { tab: value as NotificationTab }, replace: true })}
          keepMounted={false}
        >
          <Tabs.List mb="lg">
            <Tabs.Tab value="rules">{UI_MESSAGES.notifications.tabRules}</Tabs.Tab>
            <Tabs.Tab value="deliveries">{UI_MESSAGES.notifications.tabDeliveries}</Tabs.Tab>
            <Tabs.Tab value="recipients">{UI_MESSAGES.notifications.tabRecipients}</Tabs.Tab>
            <Tabs.Tab value="log">
              <PausedDot paused={paused('telegram') || paused('email')}>{UI_MESSAGES.notifications.tabLog}</PausedDot>
            </Tabs.Tab>
            <Tabs.Tab value="bot">
              <PausedDot paused={paused('telegram')}>{UI_MESSAGES.notifications.tabBot}</PausedDot>
            </Tabs.Tab>
            <Tabs.Tab value="mail">
              <PausedDot paused={paused('email')}>{UI_MESSAGES.notifications.tabMail}</PausedDot>
            </Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="rules">
            <RulesTab bot={bot.data} mail={mail.data} />
          </Tabs.Panel>
          <Tabs.Panel value="deliveries">
            <DeliveriesTab />
          </Tabs.Panel>
          <Tabs.Panel value="recipients">
            <RecipientsTab bot={bot.data} mail={mail.data} />
          </Tabs.Panel>
          {/* keepMounted={false}: опрос журнала раз в 5 с идёт, только пока вкладка открыта. */}
          <Tabs.Panel value="log">
            <DeliveryLogTab />
          </Tabs.Panel>
          <Tabs.Panel value="bot">
            <TelegramBotTab bot={bot.data} />
          </Tabs.Panel>
          <Tabs.Panel value="mail">
            <MailSettingsTab mail={mail.data} />
          </Tabs.Panel>
        </Tabs>
      )}
    </Stack>
  );
}

/** Красная точка на вкладке: канал без связи (шаг 191). */
function PausedDot({ paused, children }: { paused: boolean; children: ReactNode }) {
  return (
    <Indicator inline color="red" size={8} offset={-4} disabled={!paused}>
      {children}
    </Indicator>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function NotificationsRouteComponent() {
  return (
    <PermissionGate permission="notifications.view" fallback={<NoAccess />}>
      <NotificationsPage />
    </PermissionGate>
  );
}
