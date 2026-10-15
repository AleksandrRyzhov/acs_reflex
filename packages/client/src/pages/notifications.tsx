import { Center, Loader, Stack, Tabs } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { notificationsApi } from '../api/notifications';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { DeliveriesTab } from '../components/notifications/DeliveriesTab';
import { DeliveryLogTab } from '../components/notifications/DeliveryLogTab';
import { RecipientsTab } from '../components/notifications/RecipientsTab';
import { RulesTab } from '../components/notifications/RulesTab';
import { BotLoadError, TelegramBotTab } from '../components/notifications/TelegramBotTab';
import { PermissionGate } from '../components/PermissionGate';
import { queryKeys } from '../lib/query-keys';
import type { NotificationTab } from '../routes/notifications';

/**
 * Раздел «Рассылки» (шаги 161, 165, 167): правила, отчёты по расписанию, получатели,
 * журнал отправки и Telegram-бот.
 */
function NotificationsPage() {
  const { tab } = useSearch({ from: '/notifications' });
  const navigate = useNavigate({ from: '/notifications' });
  const bot = useQuery({ queryKey: queryKeys.notifications.bot, queryFn: notificationsApi.bot });

  // Вкладка не выбрана: бот не настроен — сначала «Бот», иначе «Правила». Решается
  // один раз при открытии: сохранение токена не должно перебрасывать на другую вкладку.
  const [defaultTab, setDefaultTab] = useState<NotificationTab | null>(null);
  if (defaultTab === null && bot.data) setDefaultTab(bot.data.configured ? 'rules' : 'bot');
  const active: NotificationTab = tab ?? defaultTab ?? 'rules';

  return (
    <Stack gap="lg">
      <PageHeader title={UI_MESSAGES.notifications.title} description={UI_MESSAGES.notifications.subtitle} />

      {bot.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {bot.isError && <BotLoadError onRetry={() => void bot.refetch()} />}

      {bot.isSuccess && (
        <Tabs
          value={active}
          onChange={(value) => void navigate({ search: { tab: value as NotificationTab }, replace: true })}
          keepMounted={false}
        >
          <Tabs.List mb="lg">
            <Tabs.Tab value="rules">{UI_MESSAGES.notifications.tabRules}</Tabs.Tab>
            <Tabs.Tab value="deliveries">{UI_MESSAGES.notifications.tabDeliveries}</Tabs.Tab>
            <Tabs.Tab value="recipients">{UI_MESSAGES.notifications.tabRecipients}</Tabs.Tab>
            <Tabs.Tab value="log">{UI_MESSAGES.notifications.tabLog}</Tabs.Tab>
            <Tabs.Tab value="bot">{UI_MESSAGES.notifications.tabBot}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="rules">
            <RulesTab bot={bot.data} />
          </Tabs.Panel>
          <Tabs.Panel value="deliveries">
            <DeliveriesTab />
          </Tabs.Panel>
          <Tabs.Panel value="recipients">
            <RecipientsTab bot={bot.data} />
          </Tabs.Panel>
          {/* keepMounted={false}: опрос журнала раз в 5 с идёт, только пока вкладка открыта. */}
          <Tabs.Panel value="log">
            <DeliveryLogTab />
          </Tabs.Panel>
          <Tabs.Panel value="bot">
            <TelegramBotTab bot={bot.data} />
          </Tabs.Panel>
        </Tabs>
      )}
    </Stack>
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
