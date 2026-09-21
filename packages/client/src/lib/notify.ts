import { notifications } from '@mantine/notifications';
import { formatErrorMessage } from '@reflex/shared';
import { ApiError } from '../api/client';

/**
 * Нотификации пользователю.
 *
 * Тексты приходят с сервера в готовом виде (поле message контрактного
 * формата), поэтому клиент их не собирает и не переводит — иначе
 * сообщения на экране и в ответе API разошлись бы.
 */
export const notify = {
  success(message: string): void {
    notifications.show({
      message,
      color: 'green',
      autoClose: 3000,
    });
  },

  error(error: unknown): void {
    notifications.show({
      message: toMessage(error),
      color: 'red',
      // Ошибку пользователь должен успеть прочесть, поэтому
      // она висит дольше успешного уведомления.
      autoClose: 7000,
    });
  },

  info(message: string): void {
    notifications.show({ message, autoClose: 4000 });
  },
};

function toMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.response.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  // Не Error и не ApiError — источник неизвестен. Берём общий текст
  // из каталога ошибок, а не свой: он должен совпадать с серверным.
  return formatErrorMessage('common.internal');
}
