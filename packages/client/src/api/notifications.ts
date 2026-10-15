import type {
  CreateTelegramRecipientDto,
  NotificationRecipientItem,
  SaveNotificationRecipientDto,
  SaveTelegramBotDto,
  TelegramBotView,
  TelegramRecipientLinkResponse,
} from '@reflex/shared';
import { api } from './client';

/** Раздел «Рассылки» (шаги 159–161): бот Telegram и получатели. */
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
};
