#!/usr/bin/env bash
#
# Сборка эталонного образа устройства.
#
# Запускается ОДИН РАЗ на одном устройстве. Результат снимается
# как образ карты и клонируется на остальные — так все устройства
# партии получают одинаковые версии всего.
#
#   sudo REFLEX_LICENSE_PUBLIC_KEY=<base64> ./build-image.sh
#
# ВАЖНО: активацию здесь НЕ выполнять. Лицензия привязана к конкретному
# оборудованию, и в клонированном образе она была бы недействительной.
# Активация — отдельный шаг provision.sh на каждом устройстве.
#
# Секретов в образе нет: ключ пин-кодов, пароль базы и ключ TLS создаёт
# provision.sh на каждом устройстве. Поэтому база здесь не создаётся
# (её пароль стал бы общим для партии), а сервер и nginx не запускаются —
# их включает provision.sh, когда секреты на месте.
#
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Запустите через sudo" >&2
  exit 1
fi

APP_DIR="${REFLEX_DIR:-/opt/reflex}"
APP_USER="${REFLEX_USER:-reflex}"
REPO_URL="${REFLEX_REPO:-}"
# Публичный ключ вендора (keygen.ts) — один на партию, не секрет.
LICENSE_PUBLIC_KEY="${REFLEX_LICENSE_PUBLIC_KEY:-}"

if [[ -z "$LICENSE_PUBLIC_KEY" ]]; then
  echo "Задайте REFLEX_LICENSE_PUBLIC_KEY — публичный ключ лицензий (вывод keygen.ts)" >&2
  exit 1
fi

echo "== 1. Обновление системы =="
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get upgrade -y
# libvips-tools — vipsthumbnail для превью фото (шаг 68, ADR-0010). Без него
# фото работают, но отдаются оригиналами.
# nginx — единственная точка входа извне (deploy/nginx/nginx.conf);
# openssl — сертификат TLS в provision.sh.
apt-get install -y curl git unzip ca-certificates ufw libvips-tools nginx openssl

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
echo "== 7. Конфигурация и каталоги данных =="
# .env без секретов: их впишет provision.sh. Права 600 — секреты появятся
# в этом же файле; nginx (www-data) его не читает.
if [[ ! -f .env ]]; then
  sed "s|^LICENSE_PUBLIC_KEY=.*|LICENSE_PUBLIC_KEY=$LICENSE_PUBLIC_KEY|" deploy/production.env > .env
fi
chown "$APP_USER:$APP_USER" .env
chmod 600 .env
# data/ обязан существовать: это ReadWritePaths юнита (иначе systemd не
# запустит сервис). Фото отдаёт nginx — каталогу нужен проход для www-data.
install -d -o "$APP_USER" -g "$APP_USER" -m 755 data data/photos data/passage-photos

echo
echo "== 8. База данных =="
# Только образ: базу создаёт provision.sh вместе с её паролем. Пароль здесь
# лишь для разбора docker-compose.yml, контейнер не запускается.
POSTGRES_PASSWORD=unused docker compose pull

echo
echo "== 9. nginx и журнал =="
sed "s|/opt/reflex|$APP_DIR|g" deploy/nginx/nginx.conf > /etc/nginx/nginx.conf
cp deploy/nginx/reflex-proxy.conf /etc/nginx/reflex-proxy.conf
# Сайт default из пакета слушает 80-й порт; наш nginx.conf его не подключает,
# но и лежать ему незачем.
rm -f /etc/nginx/sites-enabled/default
mkdir -p /etc/systemd/journald.conf.d
cp deploy/journald/reflex.conf /etc/systemd/journald.conf.d/reflex.conf
systemctl restart systemd-journald
# Сертификата ещё нет (provision.sh) — nginx не запустился бы.
systemctl disable --now nginx

echo
echo "== 10. Автозапуск =="
sed "s|/opt/reflex|$APP_DIR|g" deploy/systemd/reflex-server.service > /etc/systemd/system/reflex-server.service
systemctl daemon-reload
# Включает provision.sh: без секретов сервер падал бы и перезапускался по кругу.
systemctl disable reflex-server 2>/dev/null || true

echo
echo "== 11. Фаервол =="
# Снаружи открыт один рабочий порт — 443: интерфейс, API и SSE идут через
# nginx. Сервер (3000) и Postgres (5432) слушают только 127.0.0.1; Postgres
# к тому же опубликован Docker'ом, который ufw обходит, — поэтому привязка
# к 127.0.0.1 в docker-compose.yml, а не правило здесь.
#
# Входящего порта для устройств СКУД нет: сервер сам подключается к
# терминалам (запросы ISAPI и поток событий), а не ждёт их (этап 2).
ufw --force reset
ufw default deny incoming
ufw default allow outgoing
# SSH — для обслуживания; limit отсекает перебор паролей (6 попыток за 30 с).
ufw limit 22/tcp comment 'SSH (обслуживание)'
ufw allow 443/tcp comment 'веб-интерфейс, API (HTTPS)'
ufw --force enable

chown -R "$APP_USER:$APP_USER" "$APP_DIR"

echo
echo "================================================"
echo "Эталонный образ готов."
echo
echo "Дальше:"
echo "  1. Выключите устройство (сервер не запущен — он стартует после provision.sh)"
echo "  2. Снимите образ карты:"
echo "       dd if=/dev/mmcblk0 of=reflex-v1.img bs=4M status=progress"
echo
echo "Активацию НЕ выполняйте: она делается на каждом устройстве"
echo "отдельно через provision.sh."
echo "================================================"
