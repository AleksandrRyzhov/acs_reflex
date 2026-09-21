import { SetMetadata } from '@nestjs/common';

export const SKIP_CSRF = 'skipCsrf';

/**
 * Отключает проверку CSRF-токена на эндпоинте.
 *
 * Нужен для логина: на момент запроса сессии (а значит и CSRF-токена)
 * ещё не существует. Любое другое использование — дыра в защите,
 * поэтому декоратор должен бросаться в глаза на код-ревью.
 */
export const SkipCsrf = () => SetMetadata(SKIP_CSRF, true);
