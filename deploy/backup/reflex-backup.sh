#!/usr/bin/env bash
#
# Резервная копия устройства (шаг 83): база, фото сотрудников, секреты (.env).
#
#   sudo /opt/reflex/deploy/backup/reflex-backup.sh                 # по /etc/reflex/backup.conf (таймер — каждую ночь)
#   sudo /opt/reflex/deploy/backup/reflex-backup.sh --dest /mnt/usb/reflex
#   sudo /opt/reflex/deploy/backup/reflex-backup.sh --local         # перед обновлением ПО — на эту же SD-карту
#
# Копия — каталог reflex-<хост>-<ГГГГММДД-ЧЧММСС>/ из зашифрованных частей:
#
#   database.dump.gpg        pg_dump -Fc: все таблицы, журнал событий целиком;
#   photos.tar.gpg           data/photos без производных JPEG терминала
#                            (*.terminal.v*.jpg) — их пересоберёт синхронизация;
#   passage-photos.tar.gpg   кадры проходов — только при BACKUP_PASSAGE_PHOTOS=yes
#                            (до 90 дней, тяжелее всего остального вместе);
#   report-originals.tar.gpg оригиналы документов отчётов (ADR-0041) — при
#                            BACKUP_REPORT_ORIGINALS=yes (по умолчанию): уже
#                            зашифрованы ключами из QR, без них QR старых
#                            документов после восстановления не откроет оригинал;
#   env.gpg                  .env: без PIN_MASTER_KEY пин-коды и пароли
#                            устройств СКУД не расшифровать;
#   MANIFEST                 версия, хост, время и SHA-256 частей — открытым
#                            текстом, секретов в нём нет.
#
# Шифрование — gpg --symmetric (AES-256) ключом /etc/reflex/backup.key: его
# создаёт provision.sh и печатает для паспорта изделия. Без ключа копия
# бесполезна — храните его вне устройства. Открытый текст на носитель не
# пишется: каждая часть шифруется потоком.
#
# Копия не пишется на системную SD-карту (кроме --local): карта — то, что
# сломается первым, и журнал событий растёт бессрочно. Носитель — USB-диск
# или сетевой каталог, смонтированный в BACKUP_DIR.
#
# Итог каждой попытки — в data/backup-status.json: его показывают health
# (backup.missing / backup.failed / backup.stale) и раздел «Система».
#
# Переменные REFLEX_* ниже — для проверки скрипта вне устройства (без Docker
# и systemd); на устройстве их не задают.
set -euo pipefail

# shellcheck source=../lib/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../lib/common.sh"

CONF_FILE="${REFLEX_BACKUP_CONF:-/etc/reflex/backup.conf}"
KEY_FILE="${REFLEX_BACKUP_KEY:-/etc/reflex/backup.key}"
LOCAL_DIR="${REFLEX_BACKUP_LOCAL_DIR:-/var/backups/reflex}"
REQUIRE_EXTERNAL="${REFLEX_BACKUP_REQUIRE_EXTERNAL:-yes}"
STATUS_FILE="$APP_DIR/data/backup-status.json"

BACKUP_DIR=""
BACKUP_KEEP=14
BACKUP_PASSAGE_PHOTOS=no
BACKUP_REPORT_ORIGINALS=yes
# shellcheck source=/dev/null
[[ -f "$CONF_FILE" ]] && source "$CONF_FILE"

DEST="$BACKUP_DIR"
LOCAL=no
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dest)  DEST="$2"; shift 2 ;;
    --local) LOCAL=yes; DEST="$LOCAL_DIR"; shift ;;
    *) echo "Неизвестный аргумент: $1" >&2; exit 2 ;;
  esac
done

if [[ $EUID -ne 0 && -z "${REFLEX_DIR:-}" ]]; then
  echo "Запустите через sudo" >&2
  exit 1
fi

started_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
stage=""
result_name=""
result_size=""

# Итог попытки — в файл состояния, при любом исходе. Прежняя удачная копия
# в нём сохраняется: неудача сегодня не стирает вчерашнюю.
write_status() {
  local ok="$1" error="$2"
  mkdir -p "$(dirname "$STATUS_FILE")"
  STATUS_FILE="$STATUS_FILE" OK="$ok" ERROR="$error" STARTED="$started_at" NAME="$result_name" SIZE="$result_size" \
    bun -e '
      const { readFileSync, writeFileSync, renameSync } = require("node:fs");
      const env = process.env;
      let previous = {};
      try { previous = JSON.parse(readFileSync(env.STATUS_FILE, "utf8")); } catch {}
      const ok = env.OK === "yes";
      const status = {
        lastAttemptAt: env.STARTED,
        lastSuccessAt: ok ? env.STARTED : (previous.lastSuccessAt ?? null),
        ok,
        file: ok ? env.NAME : (previous.file ?? null),
        sizeBytes: ok ? Number(env.SIZE) : (previous.sizeBytes ?? null),
        error: ok ? null : env.ERROR,
      };
      const tmp = env.STATUS_FILE + ".tmp";
      writeFileSync(tmp, JSON.stringify(status) + "\n");
      renameSync(tmp, env.STATUS_FILE);
    '
  # Сервер (пользователь reflex) только читает.
  chmod 644 "$STATUS_FILE"
}

fail() {
  echo "ОШИБКА: $1" >&2
  [[ -n "$stage" && -d "$stage" ]] && rm -rf "$stage"
  write_status no "$1" || true
  exit 1
}

trap 'fail "резервное копирование прервано (строка $LINENO)"' ERR

[[ -f "$KEY_FILE" ]] || fail "нет ключа шифрования $KEY_FILE (его создаёт provision.sh)"
[[ -f "$APP_DIR/.env" ]] || fail "нет $APP_DIR/.env"

if [[ -z "$DEST" ]]; then
  fail "не задан каталог копий: BACKUP_DIR в $CONF_FILE или --dest"
fi
if [[ "$LOCAL" == yes ]]; then
  install -d -m 700 "$DEST"
elif [[ ! -d "$DEST" ]]; then
  fail "каталог копий $DEST недоступен — носитель не подключён?"
fi

# Носитель, а не системная SD-карта: каталог на корневой файловой системе
# означает, что USB-диск не смонтирован и запись пошла бы на карту.
if [[ "$LOCAL" != yes && "$REQUIRE_EXTERNAL" == yes ]]; then
  mount_point=$(findmnt -n -o TARGET --target "$DEST")
  if [[ "$mount_point" == "/" ]]; then
    fail "$DEST — на системной SD-карте; смонтируйте внешний носитель (docs/production.md, «Резервные копии»)"
  fi
fi

POSTGRES_USER=$(pg_env POSTGRES_USER)
POSTGRES_DB=$(pg_env POSTGRES_DB)

# Места — с запасом под фото и базу: копия, оборвавшаяся на полпути, хуже, чем
# отказ до начала.
photos_bytes=$(du -sb "$APP_DIR/data/photos" 2>/dev/null | cut -f1 || echo 0)
originals_bytes=0
if [[ "$BACKUP_REPORT_ORIGINALS" == yes ]]; then
  originals_bytes=$(du -sb "$APP_DIR/data/report-originals" 2>/dev/null | cut -f1 || echo 0)
fi
available_bytes=$(df --output=avail -B1 "$DEST" | tail -n 1 | tr -d ' ')
needed_bytes=$(( ${photos_bytes:-0} + ${originals_bytes:-0} + 512 * 1024 * 1024 ))
if (( available_bytes < needed_bytes )); then
  fail "на носителе $(( available_bytes / 1024 / 1024 )) МБ свободно, нужно не меньше $(( needed_bytes / 1024 / 1024 )) МБ"
fi

host=$(hostname -s)
name="reflex-${host}-$(date +%Y%m%d-%H%M%S)"
stage="$DEST/.${name}.partial"
mkdir -m 700 "$stage"

# Свой каталог gpg: ключи root и его настройки ни при чём, и ничего не остаётся.
GNUPGHOME=$(mktemp -d)
export GNUPGHOME
cleanup_gpg() { rm -rf "$GNUPGHOME"; }
trap cleanup_gpg EXIT

encrypt() {
  gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$KEY_FILE" \
    --symmetric --cipher-algo AES256 --compress-algo none -o "$1"
}

pg_dump_stream() {
  if [[ -n "${REFLEX_PG_DUMP:-}" ]]; then
    "$REFLEX_PG_DUMP"
  else
    compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc
  fi
}

echo "== База данных =="
pg_dump_stream | encrypt "$stage/database.dump.gpg" || fail "не удалось снять дамп базы (docker compose logs postgres)"

echo "== Фото сотрудников =="
tar -C "$APP_DIR/data" --exclude='*.terminal.v*.jpg' -cf - photos | encrypt "$stage/photos.tar.gpg" || fail "не удалось сохранить фото"

if [[ "$BACKUP_PASSAGE_PHOTOS" == yes && -d "$APP_DIR/data/passage-photos" ]]; then
  echo "== Кадры проходов =="
  tar -C "$APP_DIR/data" -cf - passage-photos | encrypt "$stage/passage-photos.tar.gpg" || fail "не удалось сохранить кадры проходов"
fi

if [[ "$BACKUP_REPORT_ORIGINALS" == yes && -d "$APP_DIR/data/report-originals" ]]; then
  echo "== Оригиналы документов =="
  tar -C "$APP_DIR/data" --exclude='*.tmp' -cf - report-originals | encrypt "$stage/report-originals.tar.gpg" || fail "не удалось сохранить оригиналы документов"
fi

echo "== Секреты (.env) =="
encrypt "$stage/env.gpg" < "$APP_DIR/.env" || fail "не удалось сохранить .env"

version=$(grep -m 1 '"version"' "$APP_DIR/packages/server/package.json" | sed -E 's/.*"version": *"([^"]+)".*/\1/')
{
  echo "format=1"
  echo "version=$version"
  echo "host=$host"
  echo "created=$started_at"
  (cd "$stage" && sha256sum -- *.gpg)
} > "$stage/MANIFEST"

mv "$stage" "$DEST/$name"
stage=""
result_name="$name"
result_size=$(du -sb "$DEST/$name" | cut -f1)

# Хранится BACKUP_KEEP последних копий этого устройства (на SD-карте при
# --local — 3: это копии перед обновлениями ПО); брошенные незаконченные — тоже
# убираются (старше суток: свежая может идти прямо сейчас).
keep="$BACKUP_KEEP"
[[ "$LOCAL" == yes ]] && keep=3
mapfile -t old < <(find "$DEST" -maxdepth 1 -type d -name "reflex-${host}-*" -printf '%f\n' | sort -r | tail -n +"$(( keep + 1 ))")
for dir in "${old[@]}"; do rm -rf -- "${DEST:?}/$dir"; done
find "$DEST" -maxdepth 1 -type d -name ".reflex-${host}-*.partial" -mtime +0 -exec rm -rf -- {} +

trap - ERR
write_status yes ""
echo "Готово: $DEST/$name ($(( result_size / 1024 / 1024 )) МБ)"
# Последняя строка — путь копии: её берёт reflex-update.sh.
echo "BACKUP_PATH=$DEST/$name"
