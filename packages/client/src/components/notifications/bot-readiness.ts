import type { TelegramBotView } from '@reflex/shared';

/**
 * Можно ли выдавать ссылки подключения: сервер строит их по имени бота из
 * `getMe`, а принимает коды только работающий опрос — бот включён.
 */
export function isBotReady(bot: TelegramBotView | undefined): boolean {
  return bot !== undefined && bot.configured && bot.enabled && bot.botUsername !== null;
}
