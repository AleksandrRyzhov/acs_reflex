#!/usr/bin/env bash
#
# Обновление ПО устройства (шаг 84) из подписанного пакета
# deploy/release/build-release.sh. Интернет не нужен: зависимости — в пакете.
#
#   sudo /opt/reflex/deploy/update/reflex-update.sh /mnt/usb/reflex-1.2.0.tar.gz
#   sudo /opt/reflex/deploy/update/reflex-update.sh --rollback     # вернуть предыдущую версию
#
# Рядом с пакетом — reflex-1.2.0.tar.gz.sha256 и .sig. Порядок:
#
#   1. подпись пакета — открытым ключом выпусков /etc/reflex/release-public.pem
#      (build-image.sh): подменённый или повреждённый пакет не ставится;
#   2. копия перед обновлением — reflex-backup.sh --local (на эту же карту,
#      /var/backups/reflex): к ней откатывается база, если что-то пойдёт не так;
#   3. сервер и база останавливаются, новый код встаёт на место старого
#      (data/ и .env переезжают в него), старый — в /opt/reflex.prev;
#   4. системные файлы версии (юниты, nginx, journald), база, prisma migrate deploy;
#   5. запуск и ожидание health (до 2 минут).
#
# Любая ошибка на шагах 3–5 — автоматический откат: прежний код, база из копии
# шага 2, запуск. Ручной откат (--rollback) делает то же позже — но всё, что
# изменилось в базе после обновления (проходы, сотрудники), будет потеряно:
# база возвращается к копии перед обновлением.
#
# Время простоя — минута-две: проходная в это время работает по правам,
# записанным в терминалы; события терминалы отдадут после запуска (курсор).
#
# Переменные REFLEX_* — для проверки скрипта вне устройства.
set -euo pipefail

# shellcheck source=../lib/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../lib/common.sh"

PUBLIC_KEY="${REFLEX_RELEASE_KEY:-/etc/reflex/release-public.pem}"
PREV_DIR="$APP_DIR.prev"
NEXT_DIR="$APP_DIR.next"
# Копия, к которой откатывается база этой версии, — путь в каталоге версии.
BACKUP_MARK=.pre-update-backup

if [[ $EUID -ne 0 && -z "${REFLEX_DIR:-}" ]]; then
  echo "Запустите через sudo" >&2
  exit 1
fi

die() {
  echo "ОШИБКА: $1" >&2
  exit 1
}

migrate() {
  if [[ -n "${REFLEX_MIGRATE:-}" ]]; then
    "$REFLEX_MIGRATE"
  else
    (cd "$APP_DIR/packages/server" && runuser -u "$APP_USER" -- /usr/local/bin/bunx --bun prisma migrate deploy)
  fi
}

reload_nginx() {
  [[ -n "${REFLEX_SKIP_SYSTEM_FILES:-}" ]] && return 0
  nginx -t && sysctl_ reload nginx
}

# Возврат к $PREV_DIR: код, системные файлы, база из копии перед обновлением.
# $1 — восстанавливать ли базу (миграции могли изменить схему).
roll_back() {
  local restore_db="$1" backup
  backup=$(cat "$APP_DIR/$BACKUP_MARK" 2>/dev/null || true)
  echo "== Откат на $(version_of "$PREV_DIR") =="
  sysctl_ stop reflex-server || true
  compose stop postgres || true

  local failed
  failed="$APP_DIR.failed-$(date +%Y%m%d%H%M%S)"
  mv "$APP_DIR/data" "$PREV_DIR/data"
  mv "$APP_DIR/.env" "$PREV_DIR/.env"
  mv "$APP_DIR" "$failed"
  mv "$PREV_DIR" "$APP_DIR"
  restore_legacy_env
  install_system_files "$APP_DIR"
  compose up -d --wait --wait-timeout 120 || die "после отката база не запустилась — docker compose logs postgres"

  if [[ "$restore_db" == yes ]]; then
    [[ -n "$backup" && -d "$backup" ]] || die "нет копии перед обновлением ($failed/$BACKUP_MARK) — база осталась после миграций новой версии"
    # Восстановление само запускает сервер и ждёт health. Скрипт — из
    # неудачной версии, если у прежней его нет (версия до шага 83).
    local restore="$APP_DIR/deploy/backup/reflex-restore.sh"
    [[ -x "$restore" ]] || restore="$failed/deploy/backup/reflex-restore.sh"
    "$restore" "$backup" --yes
  else
    sysctl_ start reflex-server
    wait_healthy || die "после отката сервер не отвечает — journalctl -u reflex-server"
  fi
  reload_nginx || true
  echo "Откат выполнен: версия $(version_of "$APP_DIR"). Неудачная — в $failed (для разбора)."
}

if [[ "${1:-}" == "--rollback" ]]; then
  [[ -d "$PREV_DIR" ]] || die "нет предыдущей версии ($PREV_DIR)"
  echo "Вернуть версию $(version_of "$PREV_DIR") вместо $(version_of "$APP_DIR")?"
  echo "База вернётся к копии перед обновлением: изменения после него будут потеряны."
  read -r -p "Введите ОТКАТ, чтобы продолжить: " answer
  [[ "$answer" == "ОТКАТ" ]] || { echo "Отменено"; exit 1; }
  roll_back yes
  exit 0
fi

PACKAGE="${1:-}"
[[ -f "$PACKAGE" ]] || die "укажите пакет: reflex-update.sh /путь/reflex-X.Y.Z.tar.gz"
[[ -f "$PACKAGE.sha256" && -f "$PACKAGE.sig" ]] || die "рядом с пакетом нужны $PACKAGE.sha256 и $PACKAGE.sig"
[[ -f "$PUBLIC_KEY" ]] || die "нет открытого ключа выпусков $PUBLIC_KEY"

echo "== Проверка подписи =="
openssl pkeyutl -verify -pubin -inkey "$PUBLIC_KEY" -rawin -in "$PACKAGE.sha256" -sigfile "$PACKAGE.sig" > /dev/null 2>&1 \
  || die "подпись пакета не сходится — пакет не от вендора или повреждён"
(cd "$(dirname "$PACKAGE")" && sha256sum -c --quiet "$(basename "$PACKAGE").sha256") \
  || die "контрольная сумма пакета не сходится — пакет повреждён"

echo "== Распаковка =="
rm -rf "$NEXT_DIR"
mkdir -p "$NEXT_DIR"
tar -xzf "$PACKAGE" -C "$NEXT_DIR" --strip-components=1
[[ -f "$NEXT_DIR/packages/server/src/main.ts" ]] || die "в пакете нет сервера — это не пакет выпуска"
old_version=$(version_of "$APP_DIR")
new_version=$(version_of "$NEXT_DIR")
echo "  $old_version → $new_version"

echo "== Копия перед обновлением =="
# Устройство до аудита 2026-10: суперпользователь базы — в postgres.env (его
# читает новый юнит), ключ копий — создать. Скрипт копии — из нового пакета,
# если у текущей версии его нет.
ensure_postgres_env
if ensure_backup_key; then
  echo "  создан ключ копий $BACKUP_KEY_FILE — перепишите в паспорт изделия: $(cat "$BACKUP_KEY_FILE")"
fi
backup_script="$APP_DIR/deploy/backup/reflex-backup.sh"
[[ -x "$backup_script" ]] || backup_script="$NEXT_DIR/deploy/backup/reflex-backup.sh"
backup_output=$("$backup_script" --local) || die "копия не сделана — обновление не начато"
backup=$(grep -E '^BACKUP_PATH=' <<< "$backup_output" | tail -n 1 | cut -d= -f2-)
[[ -d "$backup" ]] || die "копия не найдена ($backup) — обновление не начато"
echo "$backup" > "$NEXT_DIR/$BACKUP_MARK"

echo "== Остановка =="
sysctl_ stop reflex-server
compose stop postgres

echo "== Подмена кода =="
mv "$APP_DIR/data" "$NEXT_DIR/data"
mv "$APP_DIR/.env" "$NEXT_DIR/.env"
rm -rf "$PREV_DIR"
mv "$APP_DIR" "$PREV_DIR"
mv "$NEXT_DIR" "$APP_DIR"
install_system_files "$APP_DIR"

echo "== База и миграции =="
if ! compose up -d --wait --wait-timeout 120; then
  roll_back no
  die "база не запустилась с новой версией — откат выполнен"
fi
if ! migrate; then
  roll_back yes
  die "миграции не применились — откат выполнен, база — из копии перед обновлением"
fi
# Роль приложения вместо суперпользователя (аудит 2026-10); повторно — без изменений.
if ! ensure_db_app_role; then
  roll_back yes
  die "не удалось перевести приложение на роль $DB_APP_ROLE — откат выполнен"
fi

echo "== Запуск =="
# Уже установленные платы: SADP (шаг 222) и SIP-станция (шаг 213) без дублей.
# Правило, оставшееся после отката, не мешает — старая версия порт не слушает.
allow_device_firewall
sysctl_ start reflex-server
if ! wait_healthy; then
  roll_back yes
  die "новая версия не ответила за 2 минуты — откат выполнен"
fi
reload_nginx
finish_config_layout

echo
echo "Готово: версия $new_version. Предыдущая — в $PREV_DIR (откат: reflex-update.sh --rollback)."
