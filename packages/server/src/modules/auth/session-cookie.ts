import type { CookieOptions } from 'express';

/** Имя cookie сессии — его читают SessionGuard, CsrfGuard и выход. */
export const SESSION_COOKIE = 'Authorization';

/** Сессия живёт сутки — дольше рабочей смены, но не бессрочно. Столько же живёт строка `sessions` (AuthService). */
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Атрибуты cookie сессии — одни и те же при установке и снятии: браузер
 * удаляет cookie, только если совпали имя, путь и домен.
 *
 * - `httpOnly` — скрипт страницы cookie не видит: XSS не уносит сессию.
 * - `sameSite: 'strict'` — cookie не уходит ни с одним запросом, начатым с
 *   чужого сайта, даже при переходе по ссылке. Интерфейс — одностраничное
 *   приложение: все его запросы к API идут с того же адреса, поэтому Strict
 *   ничего не ломает, а подделку запроса чужой страницей (CSRF) закрывает ещё
 *   до проверки токена (CsrfGuard). Lax пропускал бы cookie на переходах
 *   верхнего уровня.
 * - `secure` — в production всегда: сервер стоит за nginx с HTTPS, и cookie
 *   не должна уйти открытым текстом даже при ошибке настройки прокси
 *   (`X-Forwarded-Proto` потерян — `request.secure` ложь). В разработке
 *   соединение — http, флаг ставится, только если запрос пришёл по HTTPS.
 */
export function sessionCookieOptions(input: { production: boolean; requestSecure: boolean }): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: input.production || input.requestSecure,
    path: '/',
  };
}
