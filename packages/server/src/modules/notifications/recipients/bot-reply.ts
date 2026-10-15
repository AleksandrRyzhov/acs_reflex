import { NOTIFICATION_MESSAGES, type NotificationText } from '@reflex/shared';
import type { DirectTelegramChat, OutgoingNotification } from '../delivery/notification-outbox';

/** Ответ бота в чат: системное сообщение `normal` (шаг 162, п. 6). */
export function botReply(chat: DirectTelegramChat, text: NotificationText): OutgoingNotification {
  const now = new Date();
  return {
    telegramChat: chat,
    content: {
      icon: '',
      title: text.title,
      lines: text.lines ?? [],
      at: now.toISOString(),
      late: false,
      priority: 'normal',
      trigger: null,
    },
    source: { kind: 'system', label: NOTIFICATION_MESSAGES.sources.system },
    createdAt: now,
  };
}
