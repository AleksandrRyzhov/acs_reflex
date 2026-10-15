import type {
  CreateTelegramRecipientDto,
  NotificationRecipientItem,
  NotificationRuleItem,
  SaveNotificationRuleDto,
  SaveNotificationRecipientDto,
  SaveTelegramBotDto,
  TelegramBotView,
  TelegramRecipientLinkResponse,
} from '@reflex/shared';
import { api } from './client';

/** Раздел «Рассылки» (шаги 159–161, 165): бот Telegram, получатели, правила. */
export const notificationsApi = {
  bot: () => api.get<TelegramBotView>('/telegram/bot'),
  saveBot: (dto: SaveTelegramBotDto) => api.put<TelegramBotView>('/telegram/bot', dto),
  checkBot: () => api.post<TelegramBotView>('/telegram/bot/check'),

  recipients: () => api.get<NotificationRecipientItem[]>('/notification-recipients'),
  createTelegramRecipient: (dto: CreateTelegramRecipientDto) =>
    api.post<TelegramRecipientLinkResponse>('/notification-recipients/telegram', dto),
  updateRecipient: (id: string, dto: SaveNotificationRecipientDto) =>
    api.put<NotificationRecipientItem>(`/notification-recipients/${id}`, dto),
  removeRecipient: (id: string) => api.delete<void>(`/notification-recipients/${id}`),
  issueTelegramLink: (id: string) =>
    api.post<TelegramRecipientLinkResponse>(`/notification-recipients/${id}/telegram-link`),
  confirmTelegram: (id: string) =>
    api.post<NotificationRecipientItem>(`/notification-recipients/${id}/telegram-confirm`),
  rejectTelegram: (id: string) =>
    api.post<NotificationRecipientItem>(`/notification-recipients/${id}/telegram-reject`),

  rules: () => api.get<NotificationRuleItem[]>('/notification-rules'),
  createRule: (dto: SaveNotificationRuleDto) => api.post<NotificationRuleItem>('/notification-rules', dto),
  updateRule: (id: string, dto: SaveNotificationRuleDto) => api.put<NotificationRuleItem>(`/notification-rules/${id}`, dto),
  setRuleEnabled: (id: string, enabled: boolean) =>
    api.put<NotificationRuleItem>(`/notification-rules/${id}/enabled`, { enabled }),
  removeRule: (id: string) => api.delete<void>(`/notification-rules/${id}`),
  testRule: (id: string) => api.post<void>(`/notification-rules/${id}/test`),
};
