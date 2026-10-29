#!/usr/bin/env bash
#
# Восстановление устройства из резервной копии reflex-backup.sh (шаг 83).
#
#   sudo /opt/reflex/deploy/backup/reflex-restore.sh /mnt/usb/reflex/reflex-reflex-a1b2c3-20261011-033112
#
# Что делает:
#   1. сверяет SHA-256 частей с MANIFEST и расшифровывает их ключом
#      /etc/reflex/backup.key (на новом устройстве — положите туда ключ из
#      паспорта изделия);
#   2. останавливает сервер и восстанавливает базу во временную БД; текущая
#      заменяется, только когда восстановление прошло без ошибок, и остаётся
#      рядом (reflex_before_restore_…) до успешного запуска;
#   3. кладёт фото сотрудников (и кадры проходов, если они в копии);
#   4. берёт из копии PIN_MASTER_KEY — без него пин-коды и пароли устройств
#      не расшифровать. Пароль базы и прочие настройки остаются этого
#      устройства; прежний .env сохраняется рядом (.env.before-restore-…);
#   5. запускает сервер и ждёт, пока он ответит.
#
# После восстановления:
#   - лицензия: на другой плате — ограниченный режим, введите новый ключ
#     (баннер «Ввести новый ключ», ADR-0027); на той же плате с новой картой —
#     совпадение 2 из 3, grace-период 14 дней;
#   - терминалы: сервер сам сверит их при подключении (счётчики людей не
#     сойдутся с базой — глубокая сверка, шаг 117) и ночью. Сразу — кнопкой
#     «Глубокая сверка» на странице каждого устройства. События, накопленные
#     терминалами после копии, дочитаются по курсору — дублей не будет.
#
# Переменные REFLEX_* — для проверки скрипта вне устройства; на устройстве их не задают.
set -euo pipefail

# shellcheck source=../lib/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../lib/common.sh"

KEY_FILE="${REFLEX_BACKUP_KEY:-/etc/reflex/backup.key}"
SYSTEMCTL="${REFLEX_SYSTEMCTL:-systemctl}"
HEALTH_URL="${REFLEX_HEALTH_URL:-http://127.0.0.1:3000/api/health}"

BACKUP=""
ASSUME_YES=no
while [[ $# -gt 0 ]]; do
  case "$1" in
    --yes) ASSUME_YES=yes; shift ;;
    -*) echo "Неизвестный аргумент: $1" >&2; exit 2 ;;
    *) BACKUP="$1"; shift ;;
  esac
done

if [[ $EUID -ne 0 && -z "${REFLEX_DIR:-}" ]]; then
  echo "Запустите через sudo" >&2
  exit 1
fi
if [[ -z "$BACKUP" || ! -f "$BACKUP/MANIFEST" ]]; then
  echo "Укажите каталог копии (в нём должен быть MANIFEST): reflex-restore.sh <каталог>" >&2
  exit 2
fi
[[ -f "$KEY_FILE" ]] || { echo "Нет ключа копий $KEY_FILE — положите туда ключ из паспорта изделия" >&2; exit 1; }

cd "$APP_DIR"
POSTGRES_USER=$(pg_env POSTGRES_USER)
POSTGRES_DB=$(pg_env POSTGRES_DB)
# Роль приложения (provision.sh): восстановленные таблицы — её, а не суперпользователя.
DB_APP_USER=$(env_get DB_APP_USER)
DB_OWNER="${DB_APP_USER:-$POSTGRES_USER}"

echo "== Проверка копии =="
grep -E '^[0-9a-f]{64}  ' "$BACKUP/MANIFEST" | (cd "$BACKUP" && sha256sum -c --quiet -) || {
  echo "ОШИБКА: части копии не совпадают с MANIFEST — копия повреждена" >&2
  exit 1
}
grep -E '^(version|host|created)=' "$BACKUP/MANIFEST" | sed 's/^/  /'

GNUPGHOME=$(mktemp -d)
export GNUPGHOME
work=$(mktemp -d)
cleanup() { rm -rf "$GNUPGHOME" "$work"; }
trap cleanup EXIT

decrypt() {
  gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$KEY_FILE" --decrypt "$1"
}

decrypt "$BACKUP/env.gpg" > "$work/env" || { echo "ОШИБКА: не расшифровать — ключ $KEY_FILE не от этой копии?" >&2; exit 1; }
chmod 600 "$work/env"
backup_pin_key=$(env_get PIN_MASTER_KEY "$work/env")
[[ -n "$backup_pin_key" ]] || { echo "ОШИБКА: в копии нет PIN_MASTER_KEY" >&2; exit 1; }

if [[ "$ASSUME_YES" != yes ]]; then
  echo
  echo "База, фото и ключ пин-кодов этого устройства будут заменены данными копии."
  read -r -p "Введите ВОССТАНОВИТЬ, чтобы продолжить: " answer
  [[ "$answer" == "ВОССТАНОВИТЬ" ]] || { echo "Отменено"; exit 1; }
fi

psql_admin() {
  if [[ -n "${REFLEX_PSQL:-}" ]]; then
    "$REFLEX_PSQL" "$@"
  else
    psql_super postgres "$@"
  fi
}
pg_restore_into() {
  local database="$1"
  local role_args=()
  [[ -n "$DB_APP_USER" ]] && role_args=(--role="$DB_APP_USER")
  if [[ -n "${REFLEX_PG_RESTORE:-}" ]]; then
    "$REFLEX_PG_RESTORE" "$database" "${role_args[@]}"
  else
    compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$database" --no-owner "${role_args[@]}" --exit-on-error
  fi
}

stamp=$(date +%Y%m%d%H%M%S)
restore_db="${POSTGRES_DB}_restore"
previous_db="${POSTGRES_DB}_before_restore_${stamp}"

echo "== Остановка сервера =="
"$SYSTEMCTL" stop reflex-server

echo "== База данных =="
psql_admin -c "DROP DATABASE IF EXISTS \"$restore_db\"" -c "CREATE DATABASE \"$restore_db\" OWNER \"$DB_OWNER\" TEMPLATE template0"
if ! decrypt "$BACKUP/database.dump.gpg" | pg_restore_into "$restore_db"; then
  psql_admin -c "DROP DATABASE IF EXISTS \"$restore_db\"" || true
  "$SYSTEMCTL" start reflex-server || true
  echo "ОШИБКА: база не восстановилась — текущая не тронута, сервер запущен снова" >&2
  exit 1
fi
# Подмена — переименованием: без подключений (сервер остановлен) это мгновенно.
psql_admin -c "ALTER DATABASE \"$POSTGRES_DB\" RENAME TO \"$previous_db\"" -c "ALTER DATABASE \"$restore_db\" RENAME TO \"$POSTGRES_DB\""

echo "== Фото =="
restore_dir() {
  local part="$1" dir="$2"
  [[ -f "$BACKUP/$part" ]] || return 0
  rm -rf "data/$dir.before-restore"
  [[ -d "data/$dir" ]] && mv "data/$dir" "data/$dir.before-restore"
  decrypt "$BACKUP/$part" | tar -C data -xf -
  chown -R "$APP_USER:$APP_USER" "data/$dir" 2>/dev/null || true
}
restore_dir photos.tar.gpg photos
restore_dir passage-photos.tar.gpg passage-photos
restore_dir report-originals.tar.gpg report-originals

echo "== Ключ пин-кодов =="
if [[ "$(env_get PIN_MASTER_KEY)" != "$backup_pin_key" ]]; then
  cp -p .env ".env.before-restore-$stamp"
  env_set PIN_MASTER_KEY "$backup_pin_key"
  echo "  взят из копии (прежний .env — .env.before-restore-$stamp)"
else
  echo "  совпадает с копией"
fi

echo "== Запуск =="
"$SYSTEMCTL" start reflex-server
healthy=no
if [[ -n "${REFLEX_SKIP_HEALTH:-}" ]]; then
  healthy=yes
else
  for _ in $(seq 1 60); do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTH_URL" || true)
    if [[ "$code" == 200 ]]; then healthy=yes; break; fi
    sleep 2
  done
fi

if [[ "$healthy" != yes ]]; then
  echo "ВНИМАНИЕ: сервер не ответил за 2 минуты (journalctl -u reflex-server)." >&2
  echo "Прежняя база сохранена как $previous_db, фото — в data/*.before-restore." >&2
  exit 1
fi

psql_admin -c "DROP DATABASE IF EXISTS \"$previous_db\""
rm -rf data/photos.before-restore data/passage-photos.before-restore data/report-originals.before-restore

echo
echo "Восстановлено из $(basename "$BACKUP")."
echo "Дальше: лицензия на другой плате — «Ввести новый ключ» в баннере; терминалы сверятся сами"
echo "(сразу — «Глубокая сверка» на странице устройства)."
