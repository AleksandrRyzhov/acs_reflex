# Шаг 229. HTTPS dev-клиента: звук и микрофон окна разговора с адреса в сети

**Этап:** — · **Зависит от:** [177], [228] · **Тип:** клиент + инструменты · **Вне плана** — по запросу заказчика 2026-10-31

## Цель

Окно разговора, открытое с телефона или другого компьютера в сети, даёт звук терминала и «Говорить» — как на
компьютере с сервером. Страница без защищённого соединения говорит, почему звука нет, а не молчит.

Причина: микрофон (`getUserMedia`) и проигрыватель звука (`AudioWorklet`) браузер даёт только в защищённом
контексте — HTTPS или `localhost`. Dev-клиент отдавался по `http://192.168.x.x:5173`; `new IntercomAudio` падал на
`audioWorklet === undefined`, окно оставалось без звука. На изделии nginx отдаёт HTTPS — там это не воспроизводится.

Прочитай: `client/vite.config.ts`, `components/intercom/IntercomPanel.tsx`, `deploy/factory/provision.sh`
(«Сертификат HTTPS»), `auth/csrf.guard.ts` (`ownOriginOf`).

## Сделать

1. `packages/client/dev-tls.ts`: самоподписанный сертификат `openssl` (ECDSA P-256, как `provision.sh`) в
   `.cache/dev-tls/`, SAN — `localhost`, имя компьютера, `.local`, `127.0.0.1` и текущие IPv4; адреса сменились —
   новый. `openssl` нет — `null` и предупреждение в консоли.
2. `vite.config.ts`: `server.https` из `ensureDevTls` при `serve`; прокси `/api` — `xfwd: true` (`X-Forwarded-Proto:
   https` → `CsrfGuard` узнаёт `https://…:5173` своим адресом, cookie сессии — `Secure`).
3. `IntercomPanel`: страница не в защищённом контексте — `IntercomAudio` не создаётся, плашка
   `intercom.mediaInsecure` / `mediaInsecureHow`, «Говорить» неактивна.
4. `scripts/ui-check.ts`: `https://localhost:5173`, `ignoreHTTPSErrors`.
5. Документы: DEV_GUIDE (адрес клиента, абзац о сертификате), ADR-0033 п. 8, README.

## Тесты

Серверный код не меняется. Вживую: клиент по `https://192.168.0.5:<порт>` — вход, cookie `Secure`, изменение с
`Origin` адреса в сети проходит CSRF; сертификат содержит адрес в сети; окно разговора 390 px — `isSecureContext`,
звук подключён; с подменённым `isSecureContext = false` — плашка и неактивная «Говорить».
