import type { FormErrors } from '@mantine/form';
import type { SyntheticEvent } from 'react';
import type { ZodType } from 'zod';
import { ApiError } from '../api/client';
import { notify } from './notify';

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
    revealInvalidField(null, firstMessage(error.fieldErrors));
    return true;
  }
  return false;
}

/**
 * Обработчик «проверка не прошла» для `form.onSubmit(handleSubmit, revealFormErrors)`.
 *
 * Без него длинная форма (шторка правила рассылки, карточка сотрудника) на
 * «Сохранить» молча подсвечивает поле за краем экрана — для пользователя кнопка
 * выглядит заглушкой. Здесь — прокрутка к первому полю с ошибкой и курсор в нём;
 * поля с ошибкой на экране нет (оно скрыто) — уведомление с текстом ошибки.
 * Отправка без события (`form.onSubmit(fn)()`) ищет поле во всём документе.
 */
export function revealFormErrors(
  errors: FormErrors,
  _values: unknown,
  event?: SyntheticEvent<HTMLFormElement>,
): void {
  revealInvalidField(event?.currentTarget ?? null, firstMessage(errors));
}

/** Первое сообщение об ошибке — для уведомления, когда поля на экране нет. */
function firstMessage(errors: Record<string, unknown>): string | null {
  for (const message of Object.values(errors)) {
    if (typeof message === 'string' && message.length > 0) return message;
  }
  return null;
}

const INVALID_FIELD = '[aria-invalid="true"]';
const FOCUSABLE = 'input, textarea, select, button';

/**
 * Первое по порядку поле с ошибкой (`aria-invalid` ставят поля Mantine и
 * `OptionCheckCards`) — в середину экрана, курсор в него. Во всём документе
 * сначала ищется в открытой шторке или окне: ошибка сервера приходит, пока они
 * открыты, а поля страницы под ними не видны. `root: null` — весь документ.
 * Без страницы (тесты в Bun) — ничего не делает.
 */
function revealInvalidField(root: ParentNode | null, fallback: string | null): void {
  if (typeof document === 'undefined' || typeof requestAnimationFrame === 'undefined') return;
  // Подсветка ошибок появится в DOM на следующем кадре.
  requestAnimationFrame(() => {
    const scope = root ?? document;
    const dialog = root === null ? document.querySelector('[role="dialog"]') : null;
    const field =
      dialog?.querySelector<HTMLElement>(INVALID_FIELD) ?? scope.querySelector<HTMLElement>(INVALID_FIELD);
    if (!field) {
      if (fallback) notify.error(fallback);
      return;
    }
    field.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const focusable = field.matches(FOCUSABLE) ? field : field.querySelector<HTMLElement>(FOCUSABLE);
    focusable?.focus({ preventScroll: true });
  });
}
