import { z } from 'zod';
import { loginSchema } from './activation';
import type { Permission } from '../permissions/catalog';

/** Данные для входа. Пароль не ограничиваем по формату — только наличием. */
export const loginRequestSchema = z.object({
  login: loginSchema,
  password: z.string().min(1, 'Введите пароль'),
});

export type LoginRequestDto = z.infer<typeof loginRequestSchema>;

/** Результат входа: sessionId уходит в httpOnly cookie, тело отдаёт только это. */
export interface LoginResponse {
  csrfToken: string;
}

/** Текущий пользователь — без passwordHash. Источник истины для клиента о состоянии сессии. */
export interface CurrentUser {
  id: string;
  login: string;
  displayName: string;
  isSuperadmin: boolean;
  /**
   * Эффективные права (уже раскрытые по implies), отсортированные —
   * иначе TanStack Query считал бы ответ изменившимся при каждом запросе.
   * У суперадмина здесь весь каталог, у оператора без прав — пустой массив.
   */
  permissions: Permission[];
  /**
   * CSRF-токен текущей сессии. Тот же, что отдаёт вход: новая вкладка
   * (или браузер после перезапуска) получает cookie сессии, но не
   * `sessionStorage` вкладки, где был вход, и без токена не могла бы
   * ничего сохранить. Чужой сайт ответ не прочитает: CORS не разрешён, а
   * cookie `SameSite=Strict` с чужого сайта и не уходит.
   */
  csrfToken: string;
}

/** Сессия в списке `/auth/sessions` — без tokenHash и csrfToken. */
export interface SessionInfo {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}
