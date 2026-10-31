#!/usr/bin/env bash
#
# Тестовый стенд: установка или обновление на плате — вторая половина
# deploy/dev/deploy-board.sh. Запускается им по SSH, от root, из каталога с
# пакетом выпуска; руками не нужен.
#
#   board-install.sh <каталог> <версия> <открытый ключ лицензий> <адрес выдачи ключей> <часовой пояс>
#
# Что делает — по состоянию платы:
#   кода нет                     → build-image.sh (ОС, Bun, Docker, nginx, zram, фаервол) и provision.sh;
#   код есть, сервер не включён  → provision.sh (прошлый запуск оборвался после build-image.sh);
#   сервер включён               → reflex-update.sh (подпись, копия, миграции, откат при ошибке).
#
# Выдача ключей — vendor-server.ts на ПК через обратный туннель SSH: плата ходит
# на 127.0.0.1, фаервол ПК ничего не пропускает снаружи.
set -euo pipefail

STAGE="$1"
VERSION="$2"
LICENSE_PUBLIC_KEY="$3"
VENDOR_HOST="$4"
TIMEZONE="$5"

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
  "$APP_DIR/deploy/factory/provision.sh" \
    --vendor-host "$VENDOR_HOST" \
    --vendor-token-file "$STAGE/vendor-token" \
    --timezone "$TIMEZONE" \
    --customer "Тестовый стенд" \
    --note "deploy-board.sh $VERSION"
}

if [[ ! -f "$APP_DIR/packages/server/src/main.ts" || ! -f /etc/reflex/release-public.pem ]]; then
  echo "== Установка с нуля: $VERSION =="
  # build-image.sh берётся из самого пакета: на плате ещё нет кода. Только
  # deploy/ — весь код build-image.sh распакует в $APP_DIR сам.
  rm -rf "$STAGE/src"
  mkdir -p "$STAGE/src"
  tar -xzf "$PACKAGE" -C "$STAGE/src" reflex/deploy
  REFLEX_LICENSE_PUBLIC_KEY="$LICENSE_PUBLIC_KEY" \
    REFLEX_RELEASE_PUBLIC_KEY_FILE="$STAGE/release-public.pem" \
    REFLEX_PACKAGE="$PACKAGE" \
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
