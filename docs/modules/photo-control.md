# Модуль photo-control — фотоконтроль

`packages/server/src/modules/photo-control/` · Клиент: `pages/photo-control.tsx` (маршрут — `routes/photo-control.tsx`), `components/photo-control/`

## Что делает

Рабочий экран охраны: для каждого устройства — последний проход с кадром, который снял терминал, рядом с фото
сотрудника из базы. Охранник сверяет лицо у двери с фото в базе.

- Только чтение `events` (события терминала, `type IS NULL`) и файлов кадров / фото.
- Всё под одним правом `photoControl.view`: у охранника нет ни журнала, ни списка сотрудников, поэтому кадры и
  фото сотрудников отдаются здесь, со своей проверкой прав (не статикой).
- Проход отдаёт направление `movement` (тот же тип, что в журнале, шаг 134): окно охраны видит «Снаружи → Офис».
- Обновление: транзитный SSE `photoControl.passage` с `deviceId` → клиент перечитывает одно окно.
- Клиент: окна устройств можно перетаскивать и менять в размере (`desk-geometry.ts`, `useDeskDrag.ts`), раскладка
  хранится в браузере. Высота окна зависит только от ширины: с фото из базы и без него она одна.
- `latest` отдаёт последний проход устройства без ограничения по давности. Сколько его показывать, решает окно:
  готовый вариант, своё значение (секунды, минуты, часы) или `holdSeconds: null` — до следующего прохода.

## API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/photo-control/devices` | `photoControl.view` | — | `PhotoControlDevice[]` |
| `GET /api/photo-control/devices/:deviceId/latest` | `photoControl.view` | `photoControlDeviceParamsSchema` | `PhotoControlLatest` |
| `GET /api/photo-control/frames/:deviceId/:serialNo/:time` | `photoControl.view` | `journalPhotoParamsSchema` | JPEG кадра |
| `GET /api/photo-control/personas/:personaId/photo` | `photoControl.view` | `photoControlPersonaParamsSchema` + `photoControlPersonaPhotoQuerySchema` | фото сотрудника |

## Зависимости

`DevicesModule` (кадры — `PassagePhotoStorage`), `DepartmentsModule`, `PersonasModule` (ФИО, фото),
`TerritoriesModule` (имена зон направления).
