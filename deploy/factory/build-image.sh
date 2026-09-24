#!/usr/bin/env bash
#
# Сборка эталонного образа устройства.
#
# Запускается ОДИН РАЗ на одном устройстве. Результат снимается
# как образ карты и клонируется на остальные — так все устройства
# партии получают одинаковые версии всего.
#
#   sudo ./build-image.sh
#
# ВАЖНО: активацию здесь НЕ выполнять. Лицензия привязана к конкретному
# оборудованию, и в клонированном образе она была бы недействительной.
# Активация — отдельный шаг provision.sh на каждом устройстве.
#
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Запустите через sudo" >&2
  exit 1
fi

APP_DIR="${REFLEX_DIR:-/opt/reflex}"
APP_USER="${REFLEX_USER:-reflex}"
REPO_URL="${REFLEX_REPO:-}"

echo "== 1. Обновление системы =="
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get upgrade -y
# libvips-tools — vipsthumbnail для превью фото (шаг 68, ADR-0010). Без него
# фото работают, но отдаются оригиналами.
apt-get install -y curl git unzip ca-certificates ufw libvips-tools

echo
echo "== 2. Docker (для PostgreSQL) =="
if ! command -v docker &>/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable docker

echo
echo "== 3. Пользователь приложения =="
# Отдельный непривилегированный пользователь: сервер не должен
# работать от root, но ему нужен доступ к /proc и /sys для отпечатка
# (эти файлы читаются всеми).
if ! id "$APP_USER" &>/dev/null; then
  useradd --system --create-home --shell /usr/sbin/nologin "$APP_USER"
fi
usermod -aG docker "$APP_USER"

echo
echo "== 4. Bun =="
if [[ ! -x /usr/local/bin/bun ]]; then
  curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash
fi
/usr/local/bin/bun --version

echo
echo "== 5. Код приложения =="
mkdir -p "$APP_DIR"
if [[ -n "$REPO_URL" ]]; then
  git clone --depth 1 "$REPO_URL" "$APP_DIR"
else
  echo "  REFLEX_REPO не задан — скопируйте код в $APP_DIR вручную"
fi

cd "$APP_DIR"

echo
echo "== 6. Зависимости =="
# Ставятся один раз здесь, а не на каждом устройстве: иначе версии
# разъедутся между партиями, собранными в разные дни.
sudo -u "$APP_USER" /usr/local/bin/bun install --frozen-lockfile
sudo -u "$APP_USER" /usr/local/bin/bun run build
cd packages/server && sudo -u "$APP_USER" /usr/local/bin/bunx --bun prisma generate && cd "$APP_DIR"

echo
echo "== 7. База данных =="
docker compose pull
# Первый запуск создаёт том и применяет миграции, чтобы у заказчика
# устройство стартовало без ожидания инициализации.
docker compose up -d
sleep 15
cd packages/server && sudo -u "$APP_USER" /usr/local/bin/bunx --bun prisma migrate deploy && cd "$APP_DIR"

echo
echo "== 8. Автозапуск =="
cp deploy/systemd/reflex-server.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable reflex-server

echo
echo "== 9. Фаервол =="
ufw --force reset
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment 'SSH (обслуживание)'
ufw allow 80/tcp comment 'веб-интерфейс'
ufw allow 443/tcp comment 'веб-интерфейс (HTTPS)'
# Порт для входящих событий от устройств СКУД добавится
# вместе с модулем интеграции (этап 2).
ufw --force enable

chown -R "$APP_USER:$APP_USER" "$APP_DIR"

echo
echo "================================================"
echo "Эталонный образ готов."
echo
echo "Дальше:"
echo "  1. Проверьте работу: systemctl status reflex-server"
echo "  2. Выключите устройство"
echo "  3. Снимите образ карты:"
echo "       dd if=/dev/mmcblk0 of=reflex-v1.img bs=4M status=progress"
echo
echo "Активацию НЕ выполняйте: она делается на каждом устройстве"
echo "отдельно через provision.sh."
echo "================================================"
