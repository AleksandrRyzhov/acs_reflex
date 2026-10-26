# Шаг 205. Профиль памяти: числа и сервер

**Этап:** вне плана · **Зависит от:** — · **Тип:** сервер · [ADR-0039](../../adr/0039-memory-profile-by-board.md)

## Что сделать

1. `common/memory-profile/memory-profile.ts`: профили `small` / `medium` / `large`, пороги по `MemTotal`
   (1536 и 3072 МиБ), `pickMemoryProfile`, `renderPostgresConf`, `renderServerEnv`. Числа — таблица ADR-0039, п. 1.
2. `common/memory-profile/cli/apply-memory-profile.ts`: `--postgres-conf`, `--server-env`, `--systemd-unit`,
   `--total-mb`. Файлы — только при изменении и через `rename`; юнит — `systemctl set-property --runtime`.
3. `MEMORY_PROFILE` в `env.schema.ts` (по умолчанию `large`), `AppConfigService.memoryProfile`.
4. `PrismaService`: `max` пула — `memoryProfile.databasePoolSize`.
5. `deviceRuntimeLimitsFor(profile)` в `device-runtime.constants.ts`: `small` — БД 2, сверка 1, фото 1, загрузки 2;
   `DEVICE_RUNTIME_LIMITS` в `devices.module.ts` — из конфигурации.

## Тесты

- `memory-profile.spec.ts`: выбор по MemTotal реальных плат; устройства берут из пула меньше, чем в нём есть;
  пул + 10 ≤ `max_connections`; `MemoryHigh` < `MemoryMax`, предел растёт с профилем; `small` укладывается в ~1 ГБ.
- `apply-memory-profile.spec.ts`: три файла и вызов `systemctl`; тот же профиль не переписывает файл.
- `env.schema.spec.ts`: `MEMORY_PROFILE` по умолчанию и чужое имя.
