# Кадры проходов (В17) — 2026-09-29, шаг 102

Живой терминал F-KD-3323PMC V4.48.40. Настройки кадров переключал заказчик в веб-интерфейсе терминала;
сервер только читал (`GET AcsCfg`, `AcsEvent`) и держал `subscribeEvent` (heartbeat 10, `channelMode=all`,
`eventMode=all` — тело как у сервера, шаг 101). В записи — коды, номера, размеры и заголовки частей;
имён, пинов и самих картинок нет. Разовые скрипты — вне репозитория.

## Переключатели веб-интерфейса → поля `AcsCfg`

Сопоставлено чтением `GET /ISAPI/AccessControl/AcsCfg?format=json` при известном положении переключателей
(раздел «Загрузка и сохранение изображения»):

| Веб-интерфейс | Поле `AcsCfg` |
|---|---|
| Сохранить снятое изображение при аутентификации | `saveVerificationPic` |
| **Выгрузить снятое изображение при аутентификации** | **`uploadVerificationPic`** |
| Сохранение изображений после привязки снимка | `saveCapPic` |
| Загрузка изображения после привязки снимка | `uploadCapPic` |
| Сохранить зарегистрированное изображение | `saveFacePic` |
| Загрузка захваченного изображения во время вызова | `uploadCapPicWhenCallEnabled` |

Подтверждено и запросами самой веб-страницы терминала (заказчик снял их в браузере; сессия и cookie сюда
не записаны): «Сохранить» страница пишет `PUT /ISAPI/AccessControl/AcsCfg?format=json` **объектом
целиком** (переключатели — ровно поля выше) и тут же `PUT /ISAPI/AccessControl/SnapConfig` (XML, с
прежними значениями: `snapTimes=1`, `snapWaitTime=0`, `snapMode=1`, `pictureSize=0xff`,
`picSizeUpperLimit=0`) — кадры распознавания от `SnapConfig` не зависят, сервер его не трогает.

«Cap» — снимок по привязке к событию (`EventCardLinkageCfg`, `capturePic`; `SnapConfig`), «Verification» —
кадр распознавания. Шаг 85 проверял `saveCapPic` — снимок по привязке, а не кадр распознавания.

## 1. Только `saveCapPic` (так показало чтение `AcsCfg`), выгрузка выключена

- `AcsEvent` (обычный и с `picEnable: true`): у проходов лицом (5/0x4b) и отказа 5/0x68 — `picturesNumber: 1`,
  **`pictureURL` нет** ни в одном событии. Проходы картой (5/0x1) — без `picturesNumber`.
- `subscribeEvent`, 120 с, проходы лицом и картой: только JSON-части событий и heartbeat, **ни одной
  бинарной части**; у 5/0x4b в потоке `picturesNumber` тоже нет.
- `EventStorageCfg` — 404 `notSupport`. `ClearPictureCfg/capabilities` — флаги `facePicture`,
  `capOrVerifyPicture`. `SnapConfig`: `snapTimes=1`, `pictureSize=0xff`.

## 2. + `saveVerificationPic` и `uploadVerificationPic` (выгрузка включена)

```
+5.4s  AccessControllerEvent 5/0x1  serial=1328 cardOrfaceOrPw           (770 B)   ← карта: кадра нет
+10.2s AccessControllerEvent 5/0x4b serial=1331 cardOrfaceOrPw picturesNumber=1 (906 B)
+10.3s BINARY 30949 B | Content-Disposition: form-data; name="Picture"; filename="Picture.jpg";
       Content-Type: image/jpeg; Content-Length: 30949; Content-ID: pictureImage | JPEG (FF D8)
```

Кадр — **следующая часть сразу после своего события**, в той же пачке (0,1 с), с `Content-Length`.

## 3. Кадры при переподключении

Поток закрыт, два прохода лицом, поток открыт снова:

```
+0.1s AccessControllerEvent 3/0x7a serial=1334                           ← закрытие прошлого потока
+0.4s AccessControllerEvent 5/0x4b serial=1335 picturesNumber=1
+0.5s BINARY 33716 B … name="Picture" … image/jpeg … Content-ID: pictureImage
+1.2s AccessControllerEvent 5/0x4b serial=1338 picturesNumber=1
+1.3s BINARY 32381 B … name="Picture" … image/jpeg … Content-ID: pictureImage
+2.0s AccessControllerEvent 5/0x1  serial=1341                           ← карта: кадра нет
+2.8s AccessControllerEvent 3/0x79 serial=1344                           ← открытие этого потока
```

**Недоставленные события терминал досылает вместе с кадрами.** В досланном событии `dateTime` — время
самого события, а не отправки (как и в образцах шага 85, `stream/alert-part-*`).

## Выводы (ADR-0017)

- Кадры отдаются **только в потоке** при `uploadVerificationPic=true`; ссылки `pictureURL` в журнале нет.
- Кадр ~30–35 КБ («Макс. размер изображения» — «Не ограничено», разрешение «Авто»).
- Кадр снимается при распознавании лица; при проходе картой кадра нет.
- При отказе (5/0x68) `picturesNumber: 1` в журнале — кадр снят; **что он приходит в потоке, не
  проверено** (отказ во время записи потока не делали) — проверить на шаге 129.
- Какой из флагов нужен для досылки (`saveVerificationPic` или хватает `uploadVerificationPic`), не
  разделено: при досылке включены оба — сервер включает оба.
