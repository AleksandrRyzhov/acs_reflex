import type { MailSettingsView, TelegramBotView } from '@reflex/shared';

/**
 * Можно ли выдавать ссылки подключения: сервер строит их по имени бота из
 * `getMe`, а принимает коды только работающий опрос — бот включён.
 */
export function isBotReady(bot: TelegramBotView | undefined): boolean {
  return bot !== undefined && bot.configured && bot.enabled && bot.botUsername !== null;
}

/**
 * Можно ли добавлять получателей-почту (шаг 171): письмо с кодом уходит сразу,
 * а сервер отказывает (`mail.notConfigured`), если почта выключена или пароль
 * зашифрован чужим ключом.
 */
export function isMailReady(mail: MailSettingsView | undefined): boolean {
  return mail !== undefined && mail.configured && mail.enabled && mail.status !== 'keyMismatch';
}
