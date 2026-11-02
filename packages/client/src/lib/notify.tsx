import { Anchor, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { UI_MESSAGES, formatErrorMessage } from '@reflex/shared';
import type { ReactNode } from 'react';
import { ApiError } from '../api/client';

/**
 * Куда ведёт ссылка в нотификации: страница сущности или список сотрудников,
 * чьё фото терминал не принял (фильтр «Фото: не подходит»).
 */
export type EntityLink = { kind: 'persona'; id: string } | { kind: 'device'; id: string } | { kind: 'rejectedPhotos' };

const LINK_LABELS: Record<EntityLink['kind'], string> = {
  persona: UI_MESSAGES.notify.openPersona,
  device: UI_MESSAGES.doorAlarm.openDevice,
  rejectedPhotos: UI_MESSAGES.photoCheck.openRejectedList,
};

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

  /** Сведение, не успех и не ошибка: серое. */
  info(message: string): void {
    notifications.show({ message, color: 'gray', autoClose: 4000 });
  },

  /**
   * Тревога (шаг 105 — взлом двери, дверь не закрыта). Не закрывается сама:
   * оператор мог отойти от монитора, и тревога не должна исчезнуть до того,
   * как он её увидит. `id` — ключ события: повторный показ той же тревоги
   * заменит нотификацию, а не добавит вторую.
   */
  /**
   * Нужно действие оператора, но не тревога (терминал не принял фото).
   * Не закрывается сама — по той же причине, что тревога: оператор мог
   * отойти. Нотификация с тем же `id` заменяется, а не добавляется вторая:
   * сводная растёт вместо того, чтобы множиться (`show` Mantine не добавляет
   * уже показанный `id`, `update` не трогает закрытый — вместе это «показать
   * или обновить»).
   */
  attention({ id, title, message, link }: { id: string; title: string; message: string; link: EntityLink | null }): void {
    const options = { id, title, message: link ? withLink(message, link, id) : message, color: 'red', autoClose: false } as const;
    notifications.update(options);
    notifications.show(options);
  },

  hide(id: string): void {
    notifications.hide(id);
  },

  /**
   * Что сейчас поменял другой оператор на этой вкладке (шаг 196, ADR-0036).
   * Одна на раздел: `id` раздела, следующая пачка заменяет текст, а не
   * добавляет вторую (update + show — как у `attention`). Не красная — это не
   * ошибка; закрывается сама.
   */
  live({ id, title, lines, link }: { id: string; title: string; lines: readonly string[]; link: EntityLink | null }): void {
    const message = (
      <Stack gap={2}>
        {lines.map((line, index) => (
          <Text key={index} size="sm" c="dimmed">
            {line}
          </Text>
        ))}
        {link && entityNavigator && <LinkAnchor link={link} notificationId={id} />}
      </Stack>
    );
    const options = { id, title, message, color: 'brand', autoClose: 6000 } as const;
    notifications.update(options);
    notifications.show(options);
  },

  /** Возвращает id нотификации — уход с вкладки тревог её закрывает (ADR-0036). */
  alarm({ id, title, message, link }: { id: string; title: string; message: string; link: EntityLink | null }): string {
    const notificationId = `alarm-${id}`;
    notifications.show({
      id: notificationId,
      title,
      message: link ? withLink(message, link, notificationId) : message,
      color: 'red',
      autoClose: false,
    });
    return notificationId;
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
      {entityNavigator && <LinkAnchor link={link} notificationId={notificationId} />}
    </Stack>
  );
}

function LinkAnchor({ link, notificationId }: { link: EntityLink; notificationId: string }) {
  return (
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
      {LINK_LABELS[link.kind]}
    </Anchor>
  );
}

function toMessage(error: unknown): string {
  // Готовый текст для пользователя — ошибка проверки формы (`revealFormErrors`).
  if (typeof error === 'string') return error;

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
