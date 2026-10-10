import { z } from 'zod';
import { loginSchema, passwordSchema } from './activation';
import { ALL_PERMISSIONS, isPermission, type Permission } from '../permissions/catalog';

/**
 * Права как элементы каталога, а не произвольные строки: неизвестное
 * значение в user_permissions — мусор, который `expandPermissions`
 * потом молча отфильтрует, а здесь его лучше отклонить сразу с понятной
 * ошибкой валидации.
 */
const permissionsSchema = z
  .array(z.string())
  .refine((values): values is Permission[] => values.every(isPermission), {
    message: `Допустимые права: ${ALL_PERMISSIONS.join(', ')}`,
  });

/** Данные для создания оператора. Подмножество прав проверяется в сервисе — там есть actor. */
export const createUserSchema = z.object({
  login: loginSchema,
  password: passwordSchema,
  displayName: z.string().trim().min(1, 'Укажите отображаемое имя').max(100),
  permissions: permissionsSchema,
  isActive: z.boolean(),
});

export type CreateUserDto = z.infer<typeof createUserSchema>;

/**
 * Изменение оператора. Без пароля — у него отдельный эндпоинт
 * (changePasswordSchema), потому что проверки там другие.
 */
export const updateUserSchema = createUserSchema.omit({ password: true }).partial();

export type UpdateUserDto = z.infer<typeof updateUserSchema>;

/**
 * Смена пароля другому оператору — отдельно от остального изменения
 * пользователя. Свой пароль меняется через `changeOwnPasswordSchema`.
 */
export const changePasswordSchema = z.object({
  password: passwordSchema,
});

export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;

/**
 * Смена своего пароля: с текущим паролем. Без него перехваченная сессия
 * (оставленный открытым браузер) превращалась бы в постоянный захват
 * учётки — новый пароль знал бы только тот, кто её перехватил.
 */
export const changeOwnPasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Введите текущий пароль'),
  password: passwordSchema,
});

export type ChangeOwnPasswordDto = z.infer<typeof changeOwnPasswordSchema>;

/** Пользователь в списке. passwordHash не отдаётся никогда. */
export interface UserListItem {
  id: string;
  login: string;
  displayName: string;
  isSuperadmin: boolean;
  isActive: boolean;
  createdAt: string;
}

/** Пользователь в карточке — то же самое плюс права. */
export interface UserDetail extends UserListItem {
  permissions: Permission[];
}
