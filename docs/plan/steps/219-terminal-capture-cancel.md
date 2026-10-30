# Шаг 219. Снятие терминалом: отмена, обрыв связи, занятый терминал

**Этап:** 2 · **Зависит от:** [124] · **Тип:** серверный + **[UI]** · **Вне плана** — по запросу заказчика 2026-10-31

## Цель

«Снять терминалом» (лицо в карточке, карта в «Выдать карту» и в «Поиске по карте») никогда не крутится бесконечно:
«Отмена» отменяет сразу, обрыв связи — понятная ошибка, повторить можно, как только терминал освободился, и окно
говорит, когда. Решения — [ADR-0043](../../adr/0043-terminal-capture-cancel-and-loss.md); поведение терминала —
разведка В22 (`isapi-recon.ts capture-cancel`).

Прочитай: `devices/capture/*`, `runtime/device-lane.ts`, `connection/device-connections.ts` (`noteTrouble`),
`client/src/components/personas/identifiers/TerminalCapture.tsx`, `CardSearchModal.tsx`.

## Сервер

1. `DeviceLane.run(priority, task, { signal })`: сигнал снимает ждущую задачу с очереди (отказ `aborted`, метод
   `QUEUE`) и прерывает идущую (сигнал задачи — общий с сигналом очереди).
2. `DEVICE_CAPTURE_SETTINGS`: `holdMs` (лицо 20 с, карта 18 с), `afterAnswerMs` (лицо 4 с, карта 0), `queueWaitMs`
   5 с, `waitBusyMs` 5 с, `cardWindowEndMinMs` 10 с. Таймаут транспорта `captureCard` 30 → 20 с.
3. `DeviceCaptures`: метка «снимает» держится до «терминал свободен» (`busyUntil`); `begin` отвечает «снимает»,
   «терминал занят ещё N мс» или даёт снятие; `onEnded` — когда терминал свободен (таймер).
4. `DeviceCaptureService.face/card(deviceId, signal)`: занят ≤ `waitBusyMs` — ждёт (прерывается сигналом), больше —
   `device.captureBusy {seconds}`; очередь ≤ `queueWaitMs`, иначе `device.busy`; исходы:
   - ответ терминала — свободен сейчас (лицо — через `afterAnswerMs`); `deviceBusy` — `device.captureBusy`;
   - карта: `404 deviceError` не раньше `cardWindowEndMinMs` — `device.captureTimeout`;
   - без ответа: отмена оператором — `device.captureCancelled` (никто не читает); таймаут или сеть —
     `device.captureConnectionLost` + `noteTrouble`; терминал занят до «начало + `holdMs`».
5. Контроллер: `AbortController` по `response` `close` без ответа → сигнал снятия.
6. `DeviceCaptureSource.windowSeconds` — окно терминала для отсчёта (лицо 15, карта 16).

## Клиент [UI]

- Общий хук снятия: `AbortController` на каждое снятие; «Отмена» во время снятия — стоп без закрытия окна;
  закрытие окна и уход со страницы — стоп; свой предел ожидания; отмена не показывает ошибку.
- Отсчёт «Смотрите в камеру — N с» / «Приложите карту — N с» с полоской, потом «Ждём ответа терминала…».
- Ошибка — в окне (`Alert`), не уведомлением; `captureBusy` — «Снять (через N с)», кнопка включается сама.
- `devicesApi.captureFace/captureCard(id, signal)`; клиент `api` не превращает отмену в «нет связи».

## Тесты

- `device-lane.spec.ts`: сигнал снимает ждущую задачу (следующая идёт), прерывает идущую; закрытие очереди — как было.
- `device-captures.spec.ts`: «снимает» → «занят N мс» → свободен по таймеру, `onEnded` один раз.
- `device-capture.e2e.spec.ts` (фейк):
  - отмена клиентом — терминал получил обрыв, очередь свободна сразу, повтор — `device.captureBusy` с секундами;
  - фейк молчит (обрыв) — `device.captureConnectionLost`, не дольше таймаута;
  - фейк отвечает `deviceBusy` — `device.captureBusy`;
  - карта: `404 deviceError` после окна — `device.captureTimeout`;
  - лицо сразу после «не дождался» — сервер ждёт `afterAnswerMs` и снимает;
  - очередь занята дольше `queueWaitMs` — `device.busy`, задача снята с очереди.
- Глазами: отсчёт, отмена, «через N с», обрыв — светлая, тёмная, 390 px.
