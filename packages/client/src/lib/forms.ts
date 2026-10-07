import type { ZodType } from 'zod';
import { ApiError } from '../api/client';

/**
 * Валидатор для `useForm` из `@mantine/form`, прогоняющий значения через
 * Zod-схему из `shared` — ту же, что использует сервер (см. `docs/PATTERNS.md`,
 * «Валидация»). Логика перенесена из `UserForm`, чтобы не писать её заново
 * на каждом экране справочника.
 */
export function zodFormValidator<T>(schema: ZodType<T>) {
  return (values: T): Record<string, string> => {
    const result = schema.safeParse(values);
    if (result.success) return {};

    const errors: Record<string, string> = {};
    for (const issue of result.error.issues) {
      errors[issue.path.join('.')] ??= issue.message;
    }
    return errors;
  };
}

/**
 * Переносит `fieldErrors` серверной ошибки в форму.
 *
 * Возвращает true, если ошибка была ApiError с fieldErrors (значит,
 * поля подсвечены и остальная обработка не нужна) — остальные ошибки
 * уходят в нотификацию сами, через mutationCache.
 */
export function applyServerFieldErrors(
  form: { setErrors: (errors: Record<string, string>) => void },
  error: unknown,
): boolean {
  if (error instanceof ApiError && error.fieldErrors) {
    form.setErrors(error.fieldErrors);
    return true;
  }
  return false;
}
