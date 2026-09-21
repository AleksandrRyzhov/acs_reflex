import { z } from 'zod';
import { loginSchema } from './activation';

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
