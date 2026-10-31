#!/usr/bin/env bash
#
# Установка или обновление на плате — вторая половина deploy/dev/deploy-board.sh.
# Запускается им по SSH, от root, из каталога с пакетом выпуска; руками не нужен.
#
#   board-install.sh --stage <каталог> --version <версия> --license-public-key <base64>
#     --vendor-host <адрес> --timezone <пояс> --ssh-user <пользователь>
#     --customer <заказчик> [--note <пометка>] [--hostname <имя>]
#
# Что делает — по состоянию платы:
#   build-image.sh не доходил до конца → он (ОС, Bun, Docker, nginx, фаервол, SSH
#                                        только по ключу) и provision.sh;
#   код есть, сервер не включён        → provision.sh (прошлый запуск оборвался после build-image.sh);
#   сервер включён                     → reflex-update.sh (подпись, копия, миграции, откат при ошибке).
#
# Выдача ключей — vendor-server.ts на ПК через обратный туннель SSH: плата ходит
# на 127.0.0.1, фаервол ПК ничего не пропускает снаружи.
set -euo pipefail

STAGE=""
VERSION=""
LICENSE_PUBLIC_KEY=""
VENDOR_HOST=""
TIMEZONE=""
SSH_USER=""
CUSTOMER=""
NOTE=""
HOST_NAME=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --stage) STAGE="$2"; shift 2 ;;
    --version) VERSION="$2"; shift 2 ;;
    --license-public-key) LICENSE_PUBLIC_KEY="$2"; shift 2 ;;
    --vendor-host) VENDOR_HOST="$2"; shift 2 ;;
    --timezone) TIMEZONE="$2"; shift 2 ;;
    --ssh-user) SSH_USER="$2"; shift 2 ;;
    --customer) CUSTOMER="$2"; shift 2 ;;
    --note) NOTE="$2"; shift 2 ;;
    --hostname) HOST_NAME="$2"; shift 2 ;;
    *) echo "Неизвестный аргумент: $1" >&2; exit 2 ;;
  esac
done

APP_DIR=/opt/reflex
PACKAGE="$STAGE/reflex-$VERSION.tar.gz"
# Токен выдачи ключей не остаётся на плате, даже если установка оборвалась.
trap 'rm -f "$STAGE/vendor-token"' EXIT

if [[ $EUID -ne 0 ]]; then
  echo "Нужен root" >&2
  exit 1
fi
[[ -f "$PACKAGE" && -f "$PACKAGE.sha256" && -f "$PACKAGE.sig" ]] || { echo "Нет пакета $PACKAGE с .sha256 и .sig" >&2; exit 1; }

provision() {
  local args=(--vendor-host "$VENDOR_HOST" --vendor-token-file "$STAGE/vendor-token"
    --timezone "$TIMEZONE" --customer "$CUSTOMER" --note "${NOTE:-$VERSION}")
  [[ -z "$HOST_NAME" ]] || args+=(--hostname "$HOST_NAME")
  "$APP_DIR/deploy/factory/provision.sh" "${args[@]}"
}

# Юнит сервера build-image.sh ставит на шаге 11 из 12: нет его — build-image.sh не
# дошёл до конца (код и ключи появляются раньше, на шагах 6–7), запускаем заново.
if [[ ! -f /etc/systemd/system/reflex-server.service || ! -f /etc/reflex/release-public.pem ]]; then
  echo "== Установка с нуля: $VERSION =="
  # build-image.sh берётся из самого пакета: на плате ещё нет кода. Только
  # deploy/ — весь код build-image.sh распакует в $APP_DIR сам.
  rm -rf "$STAGE/src"
  mkdir -p "$STAGE/src"
  tar -xzf "$PACKAGE" -C "$STAGE/src" reflex/deploy
  # Ключ этого ПК и пользователь обслуживания: build-image.sh закрывает вход по
  # SSH паролем — подбирать по сети нечего.
  REFLEX_LICENSE_PUBLIC_KEY="$LICENSE_PUBLIC_KEY" \
    REFLEX_RELEASE_PUBLIC_KEY_FILE="$STAGE/release-public.pem" \
    REFLEX_PACKAGE="$PACKAGE" \
    REFLEX_SSH_AUTHORIZED_KEYS="$STAGE/id_ed25519.pub" \
    REFLEX_SSH_USER="$SSH_USER" \
    "$STAGE/src/reflex/deploy/factory/build-image.sh"
  provision
elif ! systemctl is-enabled -q reflex-server 2>/dev/null; then
  echo "== Код есть, активации не было — provision.sh =="
  provision
else
  echo "== Обновление до $VERSION =="
  "$APP_DIR/deploy/update/reflex-update.sh" "$PACKAGE"
fi

rm -rf "$STAGE"
