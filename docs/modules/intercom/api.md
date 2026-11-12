# Модуль intercom — API видео и разговора, право

Часть документа модуля, оглавление — [intercom.md](../intercom.md).

## API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/intercom/:deviceId/media` | `intercom.use` | — | Поток `application/vnd.reflex.media` ([кадрирование](media.md#кадрирование-потока)); `Cache-Control: no-store`, `X-Accel-Buffering: no` |
| `GET /api/intercom/:deviceId/status` | `intercom.use` | — | `IntercomStatus` `{ talking: { userId, userName, startedAt } \| null; viewers; online }`. `userId` — окно не пишет «Сейчас говорит» про свой же разговор из другой вкладки |
| `POST /api/intercom/:deviceId/talk` | `intercom.use` | — | 201 `{ talkId }` (32 hex) — канал звука терминала открыт |
| `POST /api/intercom/talk/:talkId/audio` | сессия; владелец разговора в сервисе | сырое тело µ-law ≤ 1600 байт, заголовок `X-Seq` | 204 |
| `DELETE /api/intercom/talk/:talkId` | `intercom.use` | — | 204 |

Типы и пределы — `shared/src/intercom/talk.ts` (`INTERCOM_TALK_CHUNK_MAX_BYTES`, `INTERCOM_TALK_SEQ_HEADER`,
`intercomTalkIdSchema`, `IntercomStatus`, `INTERCOM_TALK_END_REASONS`).

До заголовков потока (отказ — обычный JSON с кодом):

| Проверка | Ошибка |
|---|---|
| Устройства нет | 404 `common.notFound` |
| Не включено, не принято или не на связи | 409 `intercom.deviceUnavailable` — «Видео и разговор через устройство «{name}» недоступны. Состояние: {state}» (общий для видео и разговора); `{state}` — словами из `UI_MESSAGES.devices.states` (как в колонке «Связь»), непринятое — `UI_MESSAGES.intercom.stateNotAdopted` |
| Зрителей устройства уже 4 или всего 8 | 429 `intercom.tooManyViewers` (`{max}` — какой предел) |

Открытие потока пишет в журнал `intercom.videoOpened` «Открыто видео устройства {name}» (оператор — в колонке
действующего, видно с `devices.view`, группа «Домофония»): одна запись на открытие, конец просмотра не пишется — видео
ничего не меняет, а запись на каждое закрытие окна — износ SD. Уведомлением на вкладках не всплывает
(`LIVE_NOTICE_EXCLUDED`, как выгрузка отчёта).

## Право

`intercom.use` «Видео и разговор с терминалом» (группа «Домофония», включает `devices.view`, ADR-0033, п. 8). Вызов по номеру
видят и берут адресаты снимка без `intercom.use`; дверь из этого разговора — ответивший при `canOpenDoor` или любой
с `devices.control` ([вызов](calls.md#вызов-по-номеру), ADR-0042, п. 4). Голос в этот разговор идёт тем же
`POST /intercom/talk/:talkId/audio`, но маршрут сессионный: адресат без `intercom.use` иначе не смог бы говорить.
Чужой `talkId` отсекает сервис (`404`). Открытие и закрытие обычного разговора (не вызова по номеру) требуют
`intercom.use`. Дверь обычного разговора открывает только `devices.control`.
Права проверяет `AccessGuard` при подключении; `user.permissionsChanged`, `user.deactivated`, `user.deleted` закрывают
потоки пользователя (`end(forbidden)`), переподключение снова проходит через guard — приём потока мониторинга
(ADR-0028, п. 3).
