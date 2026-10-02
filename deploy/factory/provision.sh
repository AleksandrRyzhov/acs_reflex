#!/usr/bin/env bash
#
# Фабричная активация устройства.
#
# Запускается НА УСТРОЙСТВЕ после записи эталонного образа на карту.
# Создаёт секреты устройства и базу, читает отпечаток оборудования,
# запрашивает ключ у машины вендора и записывает лицензию в базу —
# заказчик получает готовое устройство и сразу видит форму создания
# администратора.
#
#   sudo ./provision.sh --vendor-host 192.168.1.10:9000 --timezone Europe/Moscow \
#     --customer "ООО Ромашка"
#
# Повторный запуск безопасен: существующие секреты, сертификат и база не
# пересоздаются — новый PIN_MASTER_KEY сделал бы сохранённые пин-коды
# нерасшифровываемыми.
#
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Запустите через sudo" >&2
  exit 1
fi

VENDOR_HOST=""
CUSTOMER=""
NOTE=""
TIMEZONE=""
APP_DIR="${REFLEX_DIR:-/opt/reflex}"
APP_USER="${REFLEX_USER:-reflex}"
TLS_DIR=/etc/reflex/tls

while [[ $# -gt 0 ]]; do
  case "$1" in
    --vendor-host) VENDOR_HOST="$2"; shift 2 ;;
    --customer)    CUSTOMER="$2";    shift 2 ;;
    --note)        NOTE="$2";        shift 2 ;;
    --timezone)    TIMEZONE="$2";    shift 2 ;;
    --dir)         APP_DIR="$2";     shift 2 ;;
    *) echo "Неизвестный аргумент: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "$VENDOR_HOST" ]]; then
  echo "Укажите --vendor-host (адрес машины, выпускающей ключи)" >&2
  exit 1
fi

# Пояс объекта обязателен, а не «по умолчанию»: от него зависит «сегодня»
# в сроках доступа сотрудников (шаг 57) и время журнала проходов.
if [[ -z "$TIMEZONE" ]]; then
  echo "Укажите --timezone — часовой пояс объекта, например Europe/Moscow" >&2
  exit 1
fi
if ! timedatectl list-timezones | grep -qxF "$TIMEZONE"; then
  echo "Неизвестный часовой пояс: $TIMEZONE (список: timedatectl list-timezones)" >&2
  exit 1
fi

cd "$APP_DIR"

if [[ ! -f .env ]]; then
  echo "ОШИБКА: нет $APP_DIR/.env — устройство собрано не из эталонного образа (build-image.sh)." >&2
  exit 1
fi

env_get() { grep -E "^$1=" .env | head -n 1 | cut -d= -f2- || true; }
env_set() {
  if grep -qE "^$1=" .env; then
    sed -i "s|^$1=.*|$1=$2|" .env
  else
    printf '%s=%s\n' "$1" "$2" >> .env
  fi
}

echo "== Часовой пояс =="
timedatectl set-timezone "$TIMEZONE"
echo "  $TIMEZONE"

echo
echo "== Секреты устройства =="
# Свои на каждом устройстве: в эталонном образе их нет. Существующие не
# трогаются — см. шапку.
if [[ -z "$(env_get PIN_MASTER_KEY)" ]]; then
  env_set PIN_MASTER_KEY "$(openssl rand -base64 32)"
  echo "  ключ пин-кодов создан"
else
  echo "  ключ пин-кодов уже есть — не меняется"
fi
if [[ -z "$(env_get POSTGRES_PASSWORD)" ]]; then
  # hex: в DATABASE_URL без экранирования.
  DB_PASSWORD=$(openssl rand -hex 24)
  env_set POSTGRES_PASSWORD "$DB_PASSWORD"
  env_set DATABASE_URL "postgresql://$(env_get POSTGRES_USER):$DB_PASSWORD@127.0.0.1:$(env_get POSTGRES_PORT)/$(env_get POSTGRES_DB)?schema=public"
  echo "  пароль базы создан"
else
  echo "  пароль базы уже есть — не меняется"
fi
chown "$APP_USER:$APP_USER" .env
chmod 600 .env

echo
echo "== Сертификат HTTPS =="
# Самоподписанный, свой на устройстве: закрытый ключ из эталонного образа
# был бы общим для всей партии. ECDSA P-256 — рукопожатие дешевле RSA на ARM.
# Заказчик может заменить пару файлов своим сертификатом.
if [[ ! -f "$TLS_DIR/cert.pem" ]]; then
  install -d -m 755 "$TLS_DIR"
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
    -days 3650 -subj "/CN=$(hostname)" -addext "subjectAltName=DNS:$(hostname)" \
    -keyout "$TLS_DIR/key.pem" -out "$TLS_DIR/cert.pem" 2>/dev/null
  chmod 600 "$TLS_DIR/key.pem"
  echo "  создан"
else
  echo "  уже есть — не меняется"
fi

echo
echo "== База данных =="
docker compose up -d
for _ in $(seq 1 60); do
  if docker compose exec -T postgres pg_isready -q -U "$(env_get POSTGRES_USER)" 2>/dev/null; then break; fi
  sleep 1
done
docker compose exec -T postgres pg_isready -q -U "$(env_get POSTGRES_USER)" || {
  echo "ОШИБКА: база не поднялась за 60 с (docker compose logs postgres)." >&2
  exit 1
}
(cd packages/server && sudo -u "$APP_USER" /usr/local/bin/bunx --bun prisma migrate deploy)

echo
echo "== Чтение отпечатка оборудования =="

# Возвращает содержимое первого доступного файла из списка.
read_first() {
  local path
  for path in "$@"; do
    if [[ -r "$path" ]]; then
      tr -d '\0' < "$path" | tr -d '\n' | sed 's/^[[:space:]]*//; s/[[:space:]]*$//'
      return
    fi
  done
  echo ""
}

CPU_SERIAL=$(read_first \
  /proc/device-tree/serial-number \
  /sys/firmware/devicetree/base/serial-number \
  /sys/class/dmi/id/product_uuid)

SD_CID=$(read_first \
  /sys/block/mmcblk0/device/cid \
  /sys/block/mmcblk1/device/cid \
  /sys/block/mmcblk2/device/cid)

MAC=""
for iface in $(ls /sys/class/net | grep -vE '^(lo|docker|veth|br-|virbr|tun|tap|wg)' | sort); do
  candidate=$(cat "/sys/class/net/$iface/address" 2>/dev/null || echo "")
  if [[ -n "$candidate" && "$candidate" != "00:00:00:00:00:00" ]]; then
    MAC="$candidate"
    break
  fi
done

HWID="${CPU_SERIAL}|${MAC}|${SD_CID}"

echo "  Процессор: ${CPU_SERIAL:-(недоступен)}"
echo "  MAC:       ${MAC:-(недоступен)}"
echo "  SD-карта:  ${SD_CID:-(недоступна)}"

# Лицензия требует совпадения минимум двух компонентов из трёх,
# поэтому при двух недоступных активация заведомо бессмысленна.
MISSING=0
[[ -z "$CPU_SERIAL" ]] && MISSING=$((MISSING + 1))
[[ -z "$MAC" ]] && MISSING=$((MISSING + 1))
[[ -z "$SD_CID" ]] && MISSING=$((MISSING + 1))

if [[ $MISSING -gt 1 ]]; then
  echo "ОШИБКА: недоступно более одного компонента отпечатка." >&2
  echo "Лицензия не подтвердится даже на этом же устройстве." >&2
  exit 1
fi

echo
echo "== Запрос ключа у $VENDOR_HOST =="

# Тело запроса собирается через bun: ручное экранирование кавычек
# и кириллицы в shell — источник трудноуловимых ошибок.
REQUEST_BODY=$(HWID="$HWID" CUSTOMER="$CUSTOMER" NOTE="$NOTE" bun -e '
  const { HWID, CUSTOMER, NOTE } = process.env;
  process.stdout.write(JSON.stringify({
    hwid: HWID,
    customer: CUSTOMER || null,
    note: NOTE || null,
  }));
')

# Тело передаётся файлом, а не аргументом -d: так кодировка не зависит
# от локали оболочки (в консоли Windows кириллица искажалась).
REQUEST_FILE=$(mktemp)
printf '%s' "$REQUEST_BODY" > "$REQUEST_FILE"
trap 'rm -f "$REQUEST_FILE"' EXIT

RESPONSE=$(curl -fsS -X POST "http://${VENDOR_HOST}/issue" \
  -H 'content-type: application/json; charset=utf-8' \
  --data-binary "@$REQUEST_FILE") || {
    echo "ОШИБКА: машина вендора недоступна или отказала в выпуске ключа." >&2
    exit 1
  }

LICENSE_KEY=$(RESPONSE="$RESPONSE" bun -e '
  try {
    const key = JSON.parse(process.env.RESPONSE).key;
    if (typeof key === "string") process.stdout.write(key);
  } catch {}
')

if [[ -z "$LICENSE_KEY" ]]; then
  echo "ОШИБКА: в ответе нет ключа." >&2
  echo "$RESPONSE" >&2
  exit 1
fi

echo "  Ключ получен"
echo
echo "== Запись лицензии =="

/usr/local/bin/bun packages/server/src/modules/license/cli/install-license.ts --key "$LICENSE_KEY"

echo
echo "== Запуск =="
nginx -t
systemctl enable --now nginx reflex-server

echo
echo "Готово. При включении заказчик увидит форму создания администратора."
echo
echo "Адрес интерфейса: https://<IP-адрес устройства>/ (порт 80 закрыт)."
echo "Браузер предупредит о самоподписанном сертификате. Отпечаток для сверки:"
openssl x509 -in "$TLS_DIR/cert.pem" -noout -fingerprint -sha256
