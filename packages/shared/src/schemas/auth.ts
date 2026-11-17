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
/**
 * Время сервера для сравнения с часами браузера (шаг 81, риск «нет RTC»):
 * расхождение больше {@link CLOCK_SKEW_WARNING_MS} — баннер. Отдельный
 * маршрут, а не поле `CurrentUser`: время меняется на каждом запросе, а
 * кэш пользователя — нет.
 */
export interface ServerClock {
  serverTime: string;
}

/** С какого расхождения часов сервера и браузера показывается предупреждение. */
export const CLOCK_SKEW_WARNING_MS = 5 * 60 * 1000;

/**
 * Функции, которые установщик включает в `.env` платы (ADR-0052). Не лицензия и не
 * настройка оператора: значение живёт до перезапуска сервера.
 * `intercom` — домофония целиком (`INTERCOM_ENABLED`).
 */
export interface Features {
  intercom: boolean;
}

export type FeatureName = keyof Features;

export interface CurrentUser {
  id: string;
  login: string;
  displayName: string;
  isSuperadmin: boolean;
  /**
   * Эффективные права (уже раскрытые по implies), отсортированные —
   * иначе TanStack Query считал бы ответ изменившимся при каждом запросе.
   * У суперадмина здесь весь каталог, у оператора без прав — пустой массив.
   * Права выключенной функции (`permissionFeature`) сюда не попадают — и у
   * суперадмина; в ролях они остаются (ADR-0052).
   */
  permissions: Permission[];
  /** Какие функции включены на сервере (ADR-0052). */
  features: Features;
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
