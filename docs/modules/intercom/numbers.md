# Модуль intercom — справочник номеров

Часть документа модуля, оглавление — [intercom.md](../intercom.md).

## Справочник номеров

«5 — Начальник производства»: номер 1–4 цифры без ведущего нуля (терминал хранит `05` как `5`, `0` не принимает —
разведка 210), название, адресаты — учётные записи (1–16, слот в БД), флаг «можно открыть дверь», «откуда можно набрать» —
все терминалы или выбранные терминалы и зоны. Быть адресатом права не требует. Деактивированная учётная запись
остаётся в номере (`isActive: false`); удалённая уходит каскадом, и номер может остаться без адресатов.

Кнопка «Центр» — тоже номер: одна строка `intercom_settings` и необязательная замена у терминала
(`intercom_device_settings`; строки нет — общая настройка). Удаление номера обнуляет ссылки (`SetNull`), строка
терминала остаётся. На сам терминал номер «Центра» не пишется — это маршрут сервера, сверку не будит.

«Можно набрать с терминала» — одна функция `numbersAllowedOn` (`numbers/number-scope.sql.ts`): `all_terminals`, или
терминал в списке, или его зона (`devices.territory_id`). Терминал без размещения попадает только в первые два случая.
Сколько терминалов получат номер — тот же критерий, только устройства вида `faceTerminal`.

Изменение номера будит сверку **всех** устройств (`SYNC_RULES`, как у групп доступа): старое «откуда» ∪ новое может
задеть терминал, который номер только что покинул, а сигнал сверки не несёт список устройств. Смена размещения двери
уже будит сверку этого устройства — [заливка](sip-station.md#залив-на-терминал) пересчитает номера по зоне.

### Таблицы

| Таблица | Смысл | Ограничения |
|---|---|---|
| `intercom_numbers` | номер, название, флаг двери, `all_terminals` | unique `number`; CHECK `^[1-9][0-9]{0,3}$`; CHECK `length(trim(name))` 1–64 |
| `intercom_number_recipients` | адресат, `slot` 1–16 | PK (`number_id`, `slot`); unique (`number_id`, `user_id`); FK Cascade с обеих сторон |
| `intercom_number_devices` | «можно набрать с» этого терминала | PK; FK Cascade |
| `intercom_number_territories` | «с терминалов этой зоны» | PK; FK номера Cascade, зоны Restrict |
| `intercom_settings` | общая кнопка «Центр», одна строка | CHECK `id = 1`; FK номера SetNull |
| `intercom_device_settings` | замена «Центра» у терминала | PK `device_id` Cascade; номер SetNull |

### API

Схемы — `shared/src/intercom/numbers.ts`. Право справочника — `intercom.manage` (группа «Домофония», включает
`users.view` и `devices.view`).

| Метод и путь | Право | Ответ |
|---|---|---|
| `GET /api/intercom/numbers` | `intercom.manage` | `IntercomNumberView[]` |
| `GET /api/intercom/numbers/options` | `intercom.use` | `IntercomNumberOption[]` (`id`, `number`, `name`) — фильтр правила рассылки |
| `POST /api/intercom/numbers` | `intercom.manage` | `IntercomNumberView` |
| `PUT /api/intercom/numbers/:id` | `intercom.manage` | `IntercomNumberView` |
| `DELETE /api/intercom/numbers/:id` | `intercom.manage` | 204; сколько привязок «Центра» сброшено — в аудите (`affectedCount` и текст) |
| `GET /api/intercom/settings` | `intercom.manage` | `{ centerNumberId, deviceOverrides }` |
| `PUT /api/intercom/settings` | `intercom.manage` | то же; тело `{ centerNumberId }` |
| `PUT /api/intercom/devices/:deviceId/center` | `intercom.manage` | 204; `{ centerNumberId, inherit }` — `inherit` удаляет строку |
| `GET /api/users/:id/intercom-numbers` | `users.view` | `UserIntercomNumber[]` — номера, где учётка адресат, без списков терминалов |

Ошибки: `intercom.numberTaken` (409, `{ number, name, numberId }`), `intercom.numberNotFound`,
`intercom.recipientNotFound` (`{ userId }`), `intercom.deviceNotTerminal` (`{ deviceId }`). Занятый номер — `P2002`
вокруг `withDomainEvents`. Аудит: `intercom.numberCreated` / `numberUpdated` (что изменилось) / `numberDeleted` /
`centerChanged`, группа «Домофония», право `intercom.manage`.
