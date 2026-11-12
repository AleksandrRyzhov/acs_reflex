# 273. Импорт сотрудников: фото из архива, файлов или папки

> Этап 7, фаза 3 · [stage7-launch.md](../stage7-launch.md#импорт-сотрудников--что-входит) · ADR-0051, ADR-0010 ·
> после шага 272

## Зачем

Фотограф приносит архив `фото.zip`: `1024.jpg`, `1025.jpg`, `Петров Пётр Петрович.jpg`. Среди них — скан на
40 пикселей, `.heic` с айфона и файл, который ни к кому не подходит. Вручную это 2000 загрузок в карточках.
Заказчик решил: фото идут только вместе с файлом Excel, имя файла — табельный номер или ФИО строки; у
совпавшего сотрудника старое фото заменяется решением «Перезаписать из файла». После шага браузер распаковывает
архив и шлёт фото по одному. Сервер проверяет каждое теми же правилами, что ручную загрузку, и держит до
применения во временном каталоге сеанса. Предпросмотр показывает, к какой строке подошло каждое фото и что не
подошло. В окне совпадений видно «фото в базе ↔ фото в файле».

## Прочитать

- `docs/adr/0051-persona-import.md` — «Решение», «Почему не на сервере»; `docs/adr/0010-persona-photo-storage.md` —
  «Решение»
- `docs/modules/personas-import.md`
- код: `modules/personas/import/*` (шаги 270–272), `personas/photo/persona-photos.service.ts` (`upload`),
  `photo/image-probe.ts`, `photo/photo-storage.ts` (`photoRelativePath`, `ensureOriginal`, превью),
  `photo/persona-photos.controller.ts`, `photo/photo-preview.ts`, `shared/src/schemas/persona-photo.ts` (пределы),
  `devices/events/passage-photo-storage.ts` (`FREE_DISK_SPACE`), `health/health.service.ts` (`DISK_CRITICAL_BYTES`);
  клиент — `api/client.ts`, `api/personas.ts` (`photo` загрузка)

## Решения

Уже принято — не пересматривать:

1. **Источник — архив `.zip`, файлы или папка**, распаковка — в браузере (`fflate`, потоком из `File.stream()`,
   архив целиком в память не читается; ADR-0051, п. 1). Имена в архиве: с флагом UTF-8 — как UTF-8, без флага — как
   CP866. Так пишет «Сжатая ZIP-папка» Windows. Декодирует своя таблица из 128 знаков: `TextDecoder('ibm866')` есть
   не во всех средах, где идут тесты. Пропускаются каталоги, `__MACOSX/`, имена с точки, `Thumbs.db`,
   `desktop.ini`. Берётся имя без папок.
2. **Отправка — по одному фото:** `PUT /api/personas/import/:id/photos?name=<имя файла>`, сырое тело
   `image/jpeg` | `image/png`, как ручная загрузка. Три запроса одновременно, ход — счётчиком «загружено 812 из
   2000». Расширение не `.jpg`/`.jpeg`/`.png` — браузер не отправляет файл и отмечает «не JPEG и не PNG»: зачем
   гнать `.heic` по сети ради отказа. Сервер всё равно проверяет тип по подписи.
3. **Проверка на сервере — та же, что при ручной загрузке:** `PHOTO_MAX_BYTES`, `probeImage`, `PHOTO_MAX_PIXELS`,
   `PHOTO_MIN_SIDE`, те же коды (`photo.tooLarge`, `photo.invalidImage`, `photo.tooManyPixels`, `photo.tooSmall`).
   Лицо сервер не проверяет, как и сейчас: его проверяет терминал при записи; фото без лица удаляется с
   уведомлением (существующее поведение, ADR-0019). Отказ по фото — **не ошибка HTTP**: ответ 200
   `{ name, status: 'rejected', code, message }`, отказ записан в сеанс и виден в предпросмотре. Сотрудник при
   этом создаётся без фото (решение заказчика).
4. **Хранение до применения** — `<PHOTO_STORAGE_DIR>/import/<id сеанса>/`, раскладка как у хранилища
   (`photoRelativePath`): оригинал и превью тем же генератором превью. Превью делается при загрузке: оно нужно окну
   совпадений, а у применения не остаётся работы, кроме переноса файлов (шаг 274). Одинаковое содержимое под двумя
   именами — один файл (sha256). Повторная загрузка того же имени заменяет прежнюю запись.
5. **Пределы:** фото в сеансе — не больше `PERSONA_IMPORT_MAX_PHOTOS` (`personaImport.tooManyPhotos` `{max}`).
   Свободного места меньше `DISK_CRITICAL_BYTES` плюс размер фото — `personaImport.diskFull`: «На диске сервера
   мало места — фото не сохранено. Освободите место (раздел «Хранение») и продолжите».
6. **Сопоставление с строками файла** (в `import-plan.ts`; база для фото не смотрится — фото идут только с
   Excel). Имя без расширения, обрезанное:
   - равно табельному номеру строки — фото этой строки;
   - иначе по `normalizePersonaName` равно ФИО строки — этой строки. ФИО у нескольких строк —
     `personaImport.photoAmbiguous` `{name, rows}`: «назовите файл табельным номером»;
   - иначе — `personaImport.photoUnmatched` `{name}`;
   - у строки два фото — берётся фото по табельному, второе — предупреждение «лишнее фото».
7. **Фото в решении строки:** `create` — фото задаётся. `overwrite` — заменяет прежнее; тот же sha — не изменение.
   `keep` и `skip` — фото не применяется. В изменениях пары — «Фото: заменится» с превью обоих; sha фото входит в
   отпечаток (шаг 272, п. 13).
8. **Превью для окна совпадений** — `GET /api/personas/import/:id/photos/:sha?variant=thumb`, только владельцу
   сеанса, `Cache-Control: private, no-store`: сеанс короткий, кэшировать нечего.

## Сделать

**shared**

- `schemas/persona-import.ts`: `PersonaImportPhotoResult` (`name`, `status`, `sha?`, `code?`, `message?`); в
  `PersonaImportPreview` — `photos` (`accepted`, `matched`, `replaced`, `rejected`, `unmatched`, списки отказов и
  неподошедших с именем файла и текстом), у пары — `photo` (`fileSha`, `baseHasPhoto`, `change`).
- `errors/codes.ts`: `personaImport.tooManyPhotos`, `diskFull`, `photoAmbiguous`, `photoUnmatched`.

**server** (`modules/personas/import/`)

- `import-photos.ts` — `ImportPhotoStaging`: `stage(sessionId, name, bytes)` (п. 3–5), `thumbPath`, `remove(sessionId)`
  (зовёт сеанс при закрытии); сеанс хранит `name → { sha, mime } | отказ`.
- `persona-import.controller.ts`: `PUT …/photos` (`readRawBody(…, PHOTO_MAX_BYTES)`; заявленный тип — как у
  `PersonaPhotosController`), `GET …/photos/:sha` (п. 8). Оба — `personas.import`.
- `import-plan.ts` — п. 6–7; снимок шага 272 уже несёт sha фото сотрудников базы.

**client** (без экрана — экран шаг 275)

- `lib/import-photos.ts`: `collectImportPhotos(source)` — архив (п. 1) или список файлов и папка
  (`webkitRelativePath` отбрасывается) → асинхронный поток `{ name, blob }` и локальные отказы (п. 2);
  `decodeCp866(bytes)`; `uploadImportPhotos(sessionId, photos, { concurrency: 3, onProgress, signal })`.
- `api/personas.ts`: `importApi.uploadPhoto`, `importApi.photoThumbUrl`.

## Не делать

- Проверку лица до применения на терминале — нет (п. 3; заказчик: проверка как при ручной загрузке).
- Импорт фото без файла Excel и сопоставление фото с базой мимо строк файла — нет (решение заказчика).
- Распаковку архива на сервере и правку `client_max_body_size` — нет (ADR-0051, п. 1).
- Перенос в хранилище и запись строк фото — шаг 274.

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `import-photos.spec.ts` (клиент) › «архив Windows: имена CP866 без флага UTF-8 — кириллица верная» | фикстура-архив |
| `import-photos.spec.ts` (клиент) › «архив с флагом UTF-8 — имена как есть» | |
| `import-photos.spec.ts` (клиент) › «__MACOSX, Thumbs.db, папки — пропущены; имя без папок» | |
| `import-photos.spec.ts` (клиент) › «.heic — локальный отказ без отправки» | |
| `import-photos.spec.ts` (клиент) › «архив читается потоком: пик памяти не растёт с размером архива» | архив 200 МБ из повторов, прирост кучи ≪ 200 МБ |
| `persona-import.controller.e2e.spec.ts` › «фото принято: оригинал и превью в каталоге сеанса» | |
| `persona-import.controller.e2e.spec.ts` › «фото 50 px, 26 Мп, не картинка — отказ 200 с кодом ручной загрузки» | |
| `persona-import.controller.e2e.spec.ts` › «5001-е фото — tooManyPhotos; мало места — diskFull» | `FREE_DISK_SPACE` подменён |
| `persona-import.controller.e2e.spec.ts` › «превью фото — только владельцу сеанса» | |
| `persona-import.controller.e2e.spec.ts` › «закрытие сеанса удаляет его фото; хранилище не тронуто» | |
| `import-plan.spec.ts` › «1024.jpg — к строке с табельным 1024; «Петров Пётр.jpg» — по ФИО» | |
| `import-plan.spec.ts` › «ФИО у двух строк — photoAmbiguous; ни к кому — photoUnmatched» | |
| `import-plan.spec.ts` › «overwrite — фото заменится; keep — фото не применяется; тот же sha — без изменения» | |

Замер: `persona-import.load.spec.ts` › «5000 фото 600×800 в сеанс по 3 одновременно» — время и задержка цикла
событий не больше фона плюс 20 мс. Цифры — в шапку. Полный замер — шаг 276.

## Обновить документы

- `docs/modules/personas-import.md` — «Фото»: п. 1–8
- `docs/modules/personas.md` — «API»: два маршрута
- `docs/DATA_FLOW.md` — «Импорт сотрудников» и «4. Фото сотрудника»: путь фото импорта через каталог сеанса

## Готово, когда

- [ ] Архив, собранный «Сжатой ZIP-папкой» Windows с кириллическими именами, папка и выбор файлов дают одни и те
  же фото; браузер не читает архив целиком в память.
- [ ] Каждое фото проверено правилами ручной загрузки; отказ и неподошедшее видны в предпросмотре с именем файла,
  сотрудник от этого не теряется.
- [ ] Фото до применения не попадает в хранилище; закрытие и истечение сеанса удаляют его файлы.
- [ ] `bun run typecheck` и полный `bun run test` зелёные, покрытие не ниже порога.
