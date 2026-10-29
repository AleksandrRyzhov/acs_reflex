# Шаг 208. Оригинал документа по QR: хранение и API

**Этап:** вне плана · **Зависит от:** 143 · **Тип:** сервер · [ADR-0041](../../adr/0041-report-original-by-qr.md)

## Что сделать

1. `env.schema.ts`: `REPORT_ORIGINALS_DIR` (по умолчанию `data/report-originals`), `REPORT_ORIGINALS_RETENTION_DAYS`
   (целое ≥ 0, по умолчанию 365); геттеры `AppConfigService.reportOriginalsDir`/`reportOriginalsRetentionDays`;
   значения в `test-app-config.ts`, `.env.example`, `deploy/production.env`.
2. `shared/src/reports/document-original.ts`: `REPORT_ORIGINAL_KEY_PATTERN` (22 знака base64url),
   `reportOriginalRequestSchema` (`{ key }`), `parseVerifyLink(text)` → `{ number, key | null }` или `null`
   (адрес `…/verify/<номер>#<ключ>`, `reflex:doc:<номер>#<ключ>`, просто номер); `ReportDocumentPublic` +
   `original: ReportOriginalState`, `originalKeptUntil: string | null`.
3. `reports/documents/report-original-cipher.ts`: `generateOriginalKey()`, `sealOriginal(number, key, pdf)`,
   `openOriginal(number, key, sealed)` (ADR-0041, п. 1–2: HKDF, AES-256-GCM, AAD — номер, формат `RXO1`).
4. `reports/documents/report-original-store.ts`: `save(number, generatedAt, sealed)` (через временный файл и
   `rename`; мало места — не пишет), `read(number, generatedAt)`, `state(number, generatedAt)`,
   `keptUntil(generatedAt)`, `sweep(now)` (папками дней), таймер раз в час через `BackgroundWork`. Настройки —
   DI-токен `REPORT_ORIGINAL_SETTINGS`, свободное место — свой `FREE_DISK_SPACE` в модуле отчётов.
5. `ReportDocumentsService`: ключ при регистрации; QR и `verificationUrl(number, key)` — с `#<ключ>`; запись оригинала
   после коммита (сбой — предупреждение в лог); `original(number, key)`; `toPublic` — состояние оригинала.
   `ExportedDocument.originalKey` — для ссылки письма (`report-delivery-scheduler.ts`).
6. `VerifyController`: `POST /verify/:number/original` (`@Public`, `@AllowInRestrictedMode`, 10 в минуту) — PDF с
   заголовками как у выгрузки. Коды ошибок `reports.originalKeyInvalid`, `reports.originalExpired`,
   `reports.originalMissing` в `codes.ts`.
7. Документы: `modules/reports.md` (структура, API, «Документы и проверка»), `DATA_MODEL.md` (файл хранится —
   зашифрованным), ADR-0030 (ссылка на ADR-0041), `DEV_GUIDE.md` (env).

## Тесты

- `report-original-cipher.spec.ts`: туда-обратно; чужой ключ, чужой номер, испорченный байт — отказ.
- `report-original-store.spec.ts`: запись и чтение; срок (`expired`, хотя файл есть); `sweep` удаляет только старые
  дни; мало места — не пишет; `retention = 0` — не пишет, состояние `missing`.
- `document-original.spec.ts` (shared): `parseVerifyLink` — адрес, `reflex:doc:`, номер с дефисами, мусор.
- `report-documents.e2e.spec.ts`: QR с `#ключ`; `original: 'available'`; `POST …/original` с ключом — байты как у
  выгрузки; чужой ключ — 400; неизвестный номер — 404; файл удалён — `missing`/404; одиннадцатый запрос — 429.
- `access.matrix.e2e.spec.ts`: новый публичный маршрут в закрытом списке и в `RESTRICTED_MODE_MUTATIONS`.
