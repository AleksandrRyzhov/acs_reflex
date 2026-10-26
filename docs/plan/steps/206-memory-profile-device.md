# Шаг 206. Профиль памяти на устройстве

**Этап:** вне плана · **Зависит от:** [205] · **Тип:** скрипты устройства · [ADR-0039](../../adr/0039-memory-profile-by-board.md)

## Что сделать

1. `postgresql.pi.conf` — в конце `include_if_exists = '/etc/postgresql/memory/memory.conf'`;
   `docker-compose.pi.yml` — монтирование каталога `/etc/reflex/postgres-memory` (не файла — ADR-0039, п. 2).
2. `deploy/lib/common.sh`: `apply_memory_profile [--server]` (перезапуск работающей базы, если файл изменился);
   `compose` пишет профиль, если файла нет; `mem_total_mb` (`REFLEX_MEMTOTAL_MB` — подмена для проверки).
3. `deploy/systemd/reflex-prestart.sh` (исполняемый): `apply_memory_profile --server` и `compose up --wait`.
   Юнит: `ExecStartPre=+…/reflex-prestart.sh`, `EnvironmentFile=-/run/reflex/memory.env`, `RuntimeDirectory=reflex`,
   `ExecStart=… bun $REFLEX_BUN_FLAGS …`.
4. `provision.sh` — `apply_memory_profile` до запуска базы.
5. `build-image.sh`: zram (`zram-tools`, если не Armbian), выключить `dphys-swapfile`; на плате < 1536 МиБ —
   отказ собирать на месте, нужен `REFLEX_PACKAGE`.

## Проверка

- `bash -n` всех изменённых скриптов.
- `apply_memory_profile` с `REFLEX_COMPOSE` (заглушка), `REFLEX_MEMTOTAL_MB=900`: профиль `small`, перезапуск базы
  только при изменении файла.
- `postgres:18-alpine` с `postgresql.pi.conf`: с файлом профиля `small` — `shared_buffers` 64 МБ, 20 соединений;
  с пустым каталогом — прежние 128 МБ и 30.
