# Модуль intercom — пропущенные вызовы

Часть документа модуля, оглавление — [intercom.md](../intercom.md).

## Пропущенные вызовы со снимком

ADR-0042, п. 6: переадресации нет — пропущенный остаётся событием у адресатов. Файлы — `missed/`.

**Снимок.** Когда вызов начинает звонить (`ringing`, и SIP, и «Центр»), `IntercomCallSnapshots.take` просит
`GET /ISAPI/Streaming/channels/101/picture` через `DeviceLane` с приоритетом `door` (драйвер — `IsapiDriver.picture`;
ответ не JPEG → `badResponse`). Срок — `takeTimeoutMs` 3 с вместе с очередью (сигнал задачи и подстраховочная гонка).
Не успел, терминал не на связи или снимки выключены — `null`, пропущенный без фото. Канал — `MAIN_STREAM_CHANNEL` хаба
видео: `device_capabilities.video_channel` из `Streaming/channels` (первый включённый H.264; у F-KD-3323PMC 101),
не сообщил — 101. На живом терминале кадр — 75–144 мс, ~38 КБ, видео под снимком не проседает. Кадр живёт в `CallEntry.snapshot` (только память): ответ
обнуляет его — о разговорах на диск ничего не пишется (ADR-0033, п. 7).

**Пропущен.** `writeMiss` ждёт снимок (не дольше срока), пишет файл `IntercomSnapshotStore.save` до транзакции, затем
одной `withDomainEvents` — `intercom.callMissed` и строку `intercom_missed_calls` с адресатами (активные адресаты
номера минус отключённые за время звонка). Время строки — начало вызова, `ring_seconds` — от `180` (или начала) до итога.
Пропавшие за звонок устройство, номер или учётка не роняют запись: ссылка не пишется, снимки имён остаются.

**Хранилище** (`IntercomSnapshotStore`, по образцу `ReportOriginalStore`): `INTERCOM_SNAPSHOTS_DIR/ГГГГ/ММ/ДД/<id>.jpg`
(день UTC), каталоги 700, файлы 600, запись через `.tmp` + `rename`. Свободно меньше 1 ГБ (проверка не чаще раза в
минуту, одна строка лога на смену состояния) — не пишет. Уборка папками дней раз в час и сразу после смены срока;
срок — `storage_settings` (90 дней, 7…1095, [storage](../storage.md)), читается при каждой операции. Строка при уборке не меняется. В бэкап не входит (`production.md`). Модуль
`IntercomSnapshotsModule` (хранилище и репозиторий) — общий для домофонии и журнала.

| Метод и путь | Кто | Ответ |
|---|---|---|
| `GET /api/intercom/calls/missed?since=&all=` | сессия; `all=1` — только `intercom.manage`, иначе 403 `permission.denied` | `MissedCallView[]`, новые сверху, не старше 7 дней (`since` раньше — обрезается), не больше 200: `id`, `occurredAt`, `device {id \| null, name}`, `number {id \| null, number, name}`, `origin`, `reason`, `ringSeconds`, `hasSnapshot` (снят и в сроке хранения). Без `all` — только где пользователь адресат |
| `GET /api/intercom/calls/missed/:id/snapshot` | адресат этого пропущенного или `intercom.manage` | `image/jpeg`, `Cache-Control: private, max-age=3600`. Чужой, несуществующий, без снимка, удалённый по сроку — одна 404 `intercom.snapshotNotFound` |

**Журнал.** Запись `intercom.callMissed` (видна с `intercom.manage`) получает `photoUrl` — адрес снимка, пока он снят и в
сроке: одна выборка `intercom_missed_calls` на страницу, без проверки файла. Ячейка «Кадр» и окно журнала показывают его,
как кадр прохода.

**Главная.** `components/home/MissedCallsCard.tsx` — мои пропущенные за сутки (ключ `['intercom', 'calls', 'missed']`);
пусто — блока нет. Строка: миниатюра (щелчок — крупно), «14:32 · «Вход в цех» → 5 Начальник производства», причина для
адресата (`UI_MESSAGES.intercom.missed.reasons`: `unavailable` — «вы были не в сети»), «звонил N с», «Видео» — окно
разговора терминала, только с `intercom.use` и если устройство ещё есть. Новый пропущенный будит ключ адресным
`intercom.callForMe`: он уходит адресатам после записи, отдельного кадра нет.

`dev:devices` отдаёт на `picture` `testing/assets/caller-snapshot.jpg` — на dev-сервере у пропущенного видна миниатюра.
