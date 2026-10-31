# Шаг 228. CSRF: страница по адресу в сети, причины отказа, восстановление токена

**Этап:** — · **Зависит от:** [22], [127] · **Тип:** серверный + клиент · **Вне плана** — по запросу заказчика 2026-10-31

## Цель

Сохранение работает со страницы, открытой по любому адресу в сети (телефон по `http://192.168.x.x:5173`). Отказ по
CSRF говорит, что случилось и что делать, без слова «токен»; устаревший токен клиент обновляет сам. Решения —
[ADR-0045](../../adr/0045-csrf-lan-address-and-recovery.md).

Прочитай: `auth/csrf.guard.ts`, `client/src/api/client.ts`, `client/src/api/csrf.ts`, `client/vite.config.ts`,
`deploy/nginx/reflex-proxy.conf`.

## Сделать

1. `vite.config.ts`: прокси `/api` — `changeOrigin: false` (Host как у nginx).
2. `codes.ts`: `auth.originNotAllowed`, `auth.sessionChanged`; новый текст `auth.csrfTokenInvalid`.
3. `CsrfGuard`: отказ по `Origin` — `auth.originNotAllowed` и строка в лог с `Origin` и своим адресом.
4. `api/csrf.ts`: токен и id пользователя — в памяти вкладки; `useCurrentUser` кладёт оба.
5. `api/client.ts`: на `auth.csrfTokenInvalid` — общий на все отказы `/auth/me`, тот же пользователь — свежий токен
   и один повтор; другой — `auth.sessionChanged` без повтора; `/auth/me` 401 или нет связи — его ошибка.

## Тесты

- `csrf.guard.spec.ts`: адрес в сети с портом по http — пропуск; нет `Origin` — `auth.originNotAllowed`; чужой
  `Origin` — `auth.originNotAllowed`.
- `access.matrix.e2e.spec.ts`: `auth.originNotAllowed` — код отказа доступа.
- `client.spec.ts`: повтор со свежим токеном; токена нет; один `/auth/me` на три отказа; другой пользователь —
  `auth.sessionChanged`, токен прежний; сессия кончилась — `auth.sessionExpired`; второй отказ — без второго повтора;
  чужой `Origin` — без повтора.
- Вживую: браузер 390 px по адресу компьютера в сети — создание должности; то же с подменённым токеном на первом
  запросе — пользователь видит только «Должность создана».
