# 252. Задержка цикла событий: видна в мониторинге и health, исходные цифры под нагрузкой

> Этап 7, фаза 1 · [stage7-launch.md](../stage7-launch.md) · ADR-0028 · хвостов не закрывает
> Метки: [UI]

## Зачем

Сейчас нет числа, которое показало бы, что сервер «встал»: пока бухгалтер строит табель или PDF, весь процесс
занят, и звук домофона заикается, проходы ложатся в журнал с опозданием. ЦП и память этого не видят: загрузка
40 % при одном занятом ядре из четырёх выглядит нормально. Шаги 253–254 выносят тяжёлую работу в фоновые потоки,
шаг 255 решает про отдельный процесс домофонии по порогу 20 мс. Для этого нужны число и исходный замер. После
шага администратор видит задержку на вкладке «Мониторинг», health отдаёт её для прогона на плате (фаза 5), а
нагрузочный сценарий фиксирует цифры «до».

## Прочитать

- `docs/adr/0028-system-metrics-stream.md` — «Решения»
- `docs/modules/devices/health.md` — раздел «Health»
- код: `modules/system/metrics/system-metrics.{stream,sampler,source}.ts`, `modules/system/system.module.ts`,
  `modules/health/health.service.ts` и `health.service.spec.ts`, `shared/src/schemas/{system,health}.ts`,
  `client/src/components/system/SystemMonitoring.tsx`, `shared/src/messages/ui/system.ts` (раздел `monitoring`)
- образцы замера: `modules/intercom/intercom-sip-media.load.spec.ts` (звонок, задержка кадра),
  `modules/reports/reports.load.spec.ts` (данные `seedReportLoad`, табель), `modules/devices/events/device-fleet.load.spec.ts`
  (поток проходов из отдельного процесса)

## Решения

Уже принято — не пересматривать:

1. **Только число, без предупреждений** (заказчик, 2026-11-12). Кода проблемы в `HEALTH_PROBLEMS` нет: ни
   главная, ни рассылка «проблемы сервера» о задержке не сообщают. Нужен ли сигнал и с каким порогом — решить
   после шага 254 по замерам.
2. Источник — встроенный `monitorEventLoopDelay` из `node:perf_hooks` (в Bun 1.4.2 работает и пишет именно
   запаздывание сверх периода: в покое ≈ 1 мс, цикл занят 300 мс — ≈ 295 мс). Без зависимостей.
3. Монитор работает **всегда**, с запуска сервера, а не только пока открыта вкладка: health и прогон 72 ч должны
   видеть задержку без зрителя. Период замера 20 мс; окна по 10 с, хранятся последние 6 (минута) — в памяти, в БД
   ничего не пишется.
4. Показатель — за последнюю минуту: `maxMs` (худшее запаздывание) и `p99Ms` (худший из 99-х процентилей окон —
   с запасом, процентили окон не складываются). Мс с одним знаком. Первого окна ещё нет — `null`.
5. Нагрузочный сценарий фиксирует цифры, а не проверяет порог: до шагов 253–254 задержка заведомо велика.
   Проверяется только, что сценарий отработал (кадры звонка шли, все проходы записаны, монитор дал числа). Порог
   появится в шаге 254 (повтор замера).

## Сделать

**shared**

- `schemas/system.ts`: `export interface EventLoopLag { p99Ms: number; maxMs: number; windowSeconds: number }`;
  в `SystemMetrics` — поле `eventLoop: EventLoopLag | null`.
- `schemas/health.ts`: в `HealthResponse` — `eventLoop: EventLoopLag | null` (только числа — health без сессии).
- `messages/ui/system.ts`, `monitoring`: `eventLoop: 'Отзывчивость сервера'`, `eventLoopWorst: 'Худшая задержка
  за минуту'`, `eventLoopP99: '99 % задержек — не больше'`, `eventLoopHint: 'Задержка больше 20 мс — может
  заикаться звук домофона и опаздывать проходы в журнал'`, `milliseconds: (ms) => '… мс'`, `eventLoopPending:
  'Замер начнётся через 10 секунд после запуска'`.

**server**

- `modules/system/event-loop/event-loop-lag-monitor.ts`: `EventLoopLagMonitor` (`OnModuleInit`/`OnModuleDestroy`):
  включает гистограмму, раз в `windowMs` (таймер `unref`) снимает `p99`/`max` окна и сбрасывает её; `current():
  EventLoopLag | null`. Настройки — DI-токен `EVENT_LOOP_LAG_SETTINGS` (`resolutionMs: 20`, `windowMs: 10_000`,
  `windows: 6`), тест подменяет. Окно без единого замера не записывается.
- `system.module.ts`: провайдеры монитора и настроек, экспорт монитора (HealthModule уже импортирует SystemModule).
- `system-metrics.sampler.ts`: третий параметр `eventLoopLag: () => EventLoopLag | null`, поле `eventLoop` в кадре;
  `system-metrics.stream.ts` передаёт `monitor.current`.
- `health.service.ts`: поле `eventLoop` из монитора; в `problems` ничего не добавляется.
- `modules/system/event-loop/event-loop-lag.load.spec.ts` — сценарий «звонок + табель за месяц + поток проходов»
  на данных `seedReportLoad`: один SIP-вызов с потоком кадров (как в `intercom-sip-media.load.spec.ts`), 40 терминалов
  `FakeIsapiFleet` (отдельный процесс) по событию в секунду каждый. Три фазы по 20 с: (1) звонок и проходы;
  (2) то же + табель за 31 день по половине объекта подряд; (3) то же + PDF этого табеля подряд. По фазе — задержка
  цикла (своя гистограмма фазы: p50, p99, max; и `current()` монитора), задержка кадра звонка (медиана, p99,
  максимум), запаздывание пачки проходов до записи в журнал (медиана, максимум), сколько отчётов успело.
  Итог — `console.log` таблицей и константы «Замер 2026-11-12: …» в шапке файла, как у соседних load-спеков.

**client**

- `SystemMonitoring.tsx`: карточка «Отзывчивость сервера» — крупно худшая задержка за минуту, ниже p99 и
  подсказка. Цвет числа: < 20 мс — обычный, < 100 мс — оранжевый, иначе красный (число написано текстом — не
  только цветом). `eventLoop === null` — текст `eventLoopPending`.

## Не делать

- Код проблемы health, предупреждение на главной, рассылку — решение 1.
- Пул потоков, вынос PDF и табеля — шаги 253, 254. Домофонию отдельным процессом — 255.
- Запись задержки в БД или в файл — прогон 72 ч (фаза 5) читает её из health.

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `event-loop-lag-monitor.spec.ts` › «до первого окна — null» | `current()` до истечения окна |
| `event-loop-lag-monitor.spec.ts` › «занятый на 150 мс цикл виден в maxMs» | живая гистограмма, окно 100 мс: блокировка ≥ 120 мс в `maxMs`, `p99Ms ≤ maxMs` |
| `event-loop-lag-monitor.spec.ts` › «старше `windows` окон забывается» | после `windows` спокойных окон худшее значение уходит |
| `event-loop-lag-monitor.spec.ts` › «остановка модуля выключает таймер и гистограмму» | после `onModuleDestroy` окна не добавляются |
| `system-metrics.sampler.spec.ts` › «кадр несёт задержку цикла из монитора» | поле `eventLoop` = то, что вернул монитор, и `null` |
| `health.service.spec.ts` › «задержка цикла в ответе и не проблема» | `eventLoop` в ответе; при задержке 5 с `status` — `ok`, `problems` пуст |
| `system-metrics.stream.e2e.spec.ts` › кадр | в кадре есть поле `eventLoop` |
| `event-loop-lag.load.spec.ts` › «звонок + табель + проходы: исходные цифры» | см. «Сделать»; только `test:load` |

## Обновить документы

- `docs/adr/0028-system-metrics-stream.md` — «Решения»: п. про задержку цикла (монитор всегда, окна, без записи).
- `docs/modules/devices/health.md` — «Health»: поле `eventLoop`, не проблема.
- `docs/modules/client/structure.md` — строка `/system`: в мониторинге — отзывчивость сервера.
- `docs/plan/stage7-launch.md` — строка шага 252: исходные цифры (кратко) — на них ссылаются 254 и 255.

## Готово, когда

- [ ] На вкладке «Мониторинг» видна задержка цикла; занятый цикл (PDF табеля) поднимает число в течение 10 с.
- [ ] `GET /api/health` отдаёт `eventLoop`; задержка не меняет `status` и `problems`.
- [ ] `bun run test:load -- packages/server/src/modules/system` прошёл, цифры трёх фаз записаны в файл спека,
  progress-log и stage7-launch.
- [ ] `bun run typecheck` и полный `bun run test` зелёные, покрытие не ниже порога.
- [ ] [UI]: скриншоты светлой и тёмной темы и ширины ~390 px просмотрены, ошибок консоли нет.
