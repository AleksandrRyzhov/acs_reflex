import type {
  CreateEmailRecipientDto,
  CreateTelegramRecipientDto,
  DeliveryChannel,
  DeliveryChannelState,
  DeliveryLogResponse,
  MailSettingsView,
  NotificationRecipientItem,
  NotificationRuleItem,
  ReportDeliveryItem,
  SaveNotificationRuleDto,
  SaveMailSettingsDto,
  SaveNotificationRecipientDto,
  SaveReportDeliveryInput,
  SaveTelegramBotDto,
  TelegramBotView,
  TelegramRecipientLinkResponse,
} from '@reflex/shared';
import { api } from './client';

/**
 * Раздел «Рассылки» (шаги 159–161, 165, 167, 171): бот Telegram, почта, получатели,
 * правила, отчёты по расписанию, журнал.
 */
export const notificationsApi = {
  bot: () => api.get<TelegramBotView>('/telegram/bot'),
  saveBot: (dto: SaveTelegramBotDto) => api.put<TelegramBotView>('/telegram/bot', dto),
  checkBot: () => api.post<TelegramBotView>('/telegram/bot/check'),

  mail: () => api.get<MailSettingsView>('/mail/settings'),
  saveMail: (dto: SaveMailSettingsDto) => api.put<MailSettingsView>('/mail/settings', dto),
  checkMail: () => api.post<MailSettingsView>('/mail/settings/check'),
  testMail: (to: string) => api.post<void>('/mail/settings/test', { to }),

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
  testRecipient: (id: string) => api.post<void>(`/notification-recipients/${id}/test`),
  createEmailRecipient: (dto: CreateEmailRecipientDto) =>
    api.post<NotificationRecipientItem>('/notification-recipients/email', dto),
  sendEmailCode: (id: string) => api.post<void>(`/notification-recipients/${id}/email-code`),
  verifyEmail: (id: string, code: string) =>
    api.post<NotificationRecipientItem>(`/notification-recipients/${id}/email-verify`, { code }),
  changeEmail: (id: string, email: string) =>
    api.put<NotificationRecipientItem>(`/notification-recipients/${id}/email`, { email }),

  rules: () => api.get<NotificationRuleItem[]>('/notification-rules'),
  createRule: (dto: SaveNotificationRuleDto) => api.post<NotificationRuleItem>('/notification-rules', dto),
  updateRule: (id: string, dto: SaveNotificationRuleDto) => api.put<NotificationRuleItem>(`/notification-rules/${id}`, dto),
  setRuleEnabled: (id: string, enabled: boolean) =>
    api.put<NotificationRuleItem>(`/notification-rules/${id}/enabled`, { enabled }),
  removeRule: (id: string) => api.delete<void>(`/notification-rules/${id}`),
  testRule: (id: string) => api.post<void>(`/notification-rules/${id}/test`),

  deliveries: () => api.get<ReportDeliveryItem[]>('/report-deliveries'),
  createDelivery: (dto: SaveReportDeliveryInput) => api.post<ReportDeliveryItem>('/report-deliveries', dto),
  updateDelivery: (id: string, dto: SaveReportDeliveryInput) =>
    api.put<ReportDeliveryItem>(`/report-deliveries/${id}`, dto),
  setDeliveryEnabled: (id: string, enabled: boolean) =>
    api.put<ReportDeliveryItem>(`/report-deliveries/${id}/enabled`, { enabled }),
  runDelivery: (id: string) => api.post<void>(`/report-deliveries/${id}/run`),
  removeDelivery: (id: string) => api.delete<void>(`/report-deliveries/${id}`),

  log: () => api.get<DeliveryLogResponse>('/notifications/log'),

  // Состояние каналов доставки и «Отправить сейчас» (шаги 188, 191).
  channels: () => api.get<DeliveryChannelState[]>('/notifications/channels'),
  retryChannel: (channel: DeliveryChannel) =>
    api.post<DeliveryChannelState>(`/notifications/channels/${channel}/retry`),
};
