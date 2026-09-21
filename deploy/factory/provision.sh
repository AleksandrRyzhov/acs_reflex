#!/usr/bin/env bash
#
# Фабричная активация устройства.
#
# Запускается НА УСТРОЙСТВЕ после записи эталонного образа на карту.
# Читает отпечаток оборудования, запрашивает ключ у машины вендора
# и записывает лицензию в базу — заказчик получает готовое устройство
# и сразу видит форму создания администратора.
#
#   ./provision.sh --vendor-host 192.168.1.10:9000 --customer "ООО Ромашка"
#
set -euo pipefail

VENDOR_HOST=""
CUSTOMER=""
NOTE=""
APP_DIR="${REFLEX_DIR:-/opt/reflex}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --vendor-host) VENDOR_HOST="$2"; shift 2 ;;
    --customer)    CUSTOMER="$2";    shift 2 ;;
    --note)        NOTE="$2";        shift 2 ;;
    --dir)         APP_DIR="$2";     shift 2 ;;
    *) echo "Неизвестный аргумент: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "$VENDOR_HOST" ]]; then
  echo "Укажите --vendor-host (адрес машины, выпускающей ключи)" >&2
  exit 1
fi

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

cd "$APP_DIR"
bun packages/server/src/modules/license/cli/install-license.ts --key "$LICENSE_KEY"

echo
echo "Готово. При включении заказчик увидит форму создания администратора."
