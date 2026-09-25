import { Anchor, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { UI_MESSAGES, formatErrorMessage } from '@reflex/shared';
import type { ReactNode } from 'react';
import { ApiError } from '../api/client';

/** Сущность, на страницу которой ведёт ссылка в нотификации. Страница пока есть только у сотрудника. */
export type EntityLink = { kind: 'persona'; id: string };

let entityNavigator: ((link: EntityLink) => void) | null = null;
let errorSeq = 0;

/**
 * Регистрирует переход по ссылке из нотификации (шаг 70).
 *
 * `Notifications` живут вне `RouterProvider`, поэтому `Link` в них не
 * работает, а импорт `router` сюда дал бы цикл (роутер → маршруты → notify).
 * Навигатор регистрирует `main.tsx` после создания роутера.
 */
export function setNotifyNavigator(fn: (link: EntityLink) => void): void {
  entityNavigator = fn;
}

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
    const link = toEntityLink(error);
    // Свой id — чтобы клик по ссылке мог закрыть именно эту нотификацию.
    const id = `error-${++errorSeq}`;
    notifications.show({
      id,
      message: link ? withLink(toMessage(error), link, id) : toMessage(error),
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

/** Ссылка на конфликтующего сотрудника — сервер кладёт его id в params.personaId (persona.cardTaken и др.). */
function toEntityLink(error: unknown): EntityLink | null {
  if (!(error instanceof ApiError)) return null;
  const personaId = error.params?.personaId;
  return typeof personaId === 'string' ? { kind: 'persona', id: personaId } : null;
}

function withLink(message: string, link: EntityLink, notificationId: string): ReactNode {
  return (
    <Stack gap={4}>
      <Text size="sm">{message}</Text>
      {entityNavigator && (
        <Anchor
          component="button"
          type="button"
          size="sm"
          ta="left"
          onClick={() => {
            // Переход сделан — нотификация своё отработала, закрываем её.
            notifications.hide(notificationId);
            entityNavigator?.(link);
          }}
        >
          {UI_MESSAGES.notify.openPersona}
        </Anchor>
      )}
    </Stack>
  );
}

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
