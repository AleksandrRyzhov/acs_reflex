#!/usr/bin/env bash
#
# Тестовый стенд одной командой: собрать пакет из рабочей копии и поставить его
# на плату с голым Debian по SSH — или обновить, если уже стоит.
#
#   ./deploy/dev/deploy-board.sh user@192.168.0.50
#   ./deploy/dev/deploy-board.sh user@192.168.0.50 --timezone Asia/Yekaterinburg
#   ./deploy/dev/deploy-board.sh user@192.168.0.50 --skip-build     # последний собранный пакет
#   ./deploy/dev/deploy-board.sh user@192.168.0.50 --ssh-port 2222
#
# Запуск — на ПК разработки (Git Bash на Windows или Linux) из корня репозитория.
# Нужны Docker (сборка под arm64 — build-release.sh --docker), bun, ssh, openssl.
# На плате — 64-битный Debian (aarch64), пользователь с sudo или root.
#
# Что делает:
#   1. ключи стенда в licenses/private/ (в .gitignore): лицензий — тот же, что у
#      dev:setup, выпусков и токен выдачи ключей — создаёт, если их нет;
#   2. вход по SSH-ключу: создаёт ~/.ssh/id_ed25519, если его нет, и один раз
#      спрашивает пароль платы, чтобы положить ключ в authorized_keys;
#   3. пакет из рабочей копии как есть (build-release.sh --worktree --docker),
#      версия 0.0.0-dev.<дата>.<время>;
#   4. выдача ключей лицензий на ПК (vendor-server.ts) — плата достаёт её через
#      обратный туннель SSH, снаружи на ПК ничего не открывается;
#   5. на плате (deploy/dev/board-install.sh, один запрос пароля sudo): с нуля —
#      build-image.sh и provision.sh, дальше — reflex-update.sh.
#
# Вывод с платы — ещё и в licenses/private/boards/<плата>.log: там паспорт
# изделия (код настройки, ключ копий).
#
# Это стенд, а не выпуск заказчику: пакет собран не из коммита, ключ выпусков
# лежит рядом с кодом. Поставка — docs/production.md.
set -euo pipefail

TARGET=""
TIMEZONE="Europe/Moscow"
SKIP_BUILD=false
SSH_PORT=22
while [[ $# -gt 0 ]]; do
  case "$1" in
    --timezone) TIMEZONE="$2"; shift 2 ;;
    --skip-build) SKIP_BUILD=true; shift ;;
    --ssh-port) SSH_PORT="$2"; shift 2 ;;
    -*) echo "Неизвестный аргумент: $1" >&2; exit 2 ;;
    *) TARGET="$1"; shift ;;
  esac
done
if [[ -z "$TARGET" ]]; then
  echo "Укажите плату: deploy-board.sh user@адрес [--timezone Europe/Moscow] [--skip-build] [--ssh-port 22]" >&2
  exit 2
fi

ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"
KEYS="$ROOT/licenses/private"
RELEASE_KEY="$KEYS/release-private.pem"
RELEASE_PUBLIC="$KEYS/release-public.pem"
TOKEN_FILE="$KEYS/vendor-token"
VENDOR_KEY="$KEYS/vendor-private.pem"
# Порт выдачи ключей — один и тот же на ПК и (через туннель) на плате, только loopback.
VENDOR_PORT=19000
SSH_KEY="$HOME/.ssh/id_ed25519"
SSH_OPTS=(-o ConnectTimeout=10 -o ServerAliveInterval=30 -o Port="$SSH_PORT" -i "$SSH_KEY")
# Не /tmp: в Debian 13 это tmpfs, пакет на 130 МБ лёг бы в память платы с 1 ГБ.
REMOTE_STAGE=/var/tmp/reflex-deploy

step() { printf '\n\033[1m== %s ==\033[0m\n' "$1"; }
die() { echo "ОШИБКА: $1" >&2; exit 1; }

step "Проверка ПК"
for tool in git bun docker ssh scp ssh-keygen openssl tar curl; do
  command -v "$tool" &>/dev/null || die "нет $tool"
done
docker info &>/dev/null || die "Docker не отвечает — запустите Docker Desktop"

step "Ключи стенда (licenses/private/)"
mkdir -p "$KEYS"
if [[ ! -f "$VENDOR_KEY" ]]; then
  bun packages/server/src/modules/license/cli/keygen.ts > /dev/null
  echo "  создан ключ лицензий"
fi
LICENSE_PUBLIC_KEY=$(bun -e "
  const { createPublicKey } = require('node:crypto');
  const pem = require('node:fs').readFileSync(process.argv[1], 'utf8');
  process.stdout.write(createPublicKey(pem).export({ type: 'spki', format: 'der' }).toString('base64'));
" "$VENDOR_KEY")
if [[ ! -f "$RELEASE_KEY" ]]; then
  (umask 077; openssl genpkey -algorithm ed25519 -out "$RELEASE_KEY" 2>/dev/null)
  echo "  создан ключ выпусков"
fi
openssl pkey -in "$RELEASE_KEY" -pubout -out "$RELEASE_PUBLIC" 2>/dev/null
if [[ ! -f "$TOKEN_FILE" ]]; then
  (umask 077; openssl rand -hex 24 > "$TOKEN_FILE")
  echo "  создан токен выдачи ключей"
fi
echo "  готово"

step "SSH: $TARGET"
if [[ ! -f "$SSH_KEY" ]]; then
  ssh-keygen -q -t ed25519 -N "" -C "reflex-dev@$(hostname)" -f "$SSH_KEY"
  echo "  создан ключ $SSH_KEY"
fi
if ! ssh "${SSH_OPTS[@]}" -o BatchMode=yes -o StrictHostKeyChecking=accept-new "$TARGET" true 2>/dev/null; then
  echo "  входа по ключу нет — введите пароль пользователя платы (один раз):"
  ssh -o ConnectTimeout=10 -o Port="$SSH_PORT" -o StrictHostKeyChecking=accept-new "$TARGET" \
    'umask 077 && mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys' < "$SSH_KEY.pub" \
    || die "не удалось войти на плату. Плату перепрошили — у неё новый ключ хоста: ssh-keygen -R ${TARGET#*@}"
  ssh "${SSH_OPTS[@]}" -o BatchMode=yes "$TARGET" true || die "вход по ключу так и не заработал"
fi
read -r arch mem_mb os_id remote_user has_sudo < <(ssh "${SSH_OPTS[@]}" "$TARGET" \
  '. /etc/os-release; echo "$(uname -m) $(awk "/^MemTotal:/ {print int(\$2/1024)}" /proc/meminfo) $ID $(id -un) $(command -v sudo >/dev/null && echo yes || echo no)"')
echo "  $os_id, $arch, $mem_mb МиБ, пользователь $remote_user"
[[ "$arch" == aarch64 ]] || die "плата не 64-битная ($arch): Bun на ней не работает"
[[ "$os_id" == debian || "$os_id" == ubuntu ]] || echo "  ВНИМАНИЕ: $os_id — скрипты установки проверялись на Debian"
if [[ "$remote_user" == root ]]; then
  SUDO=""
elif [[ "$has_sudo" == yes ]]; then
  SUDO="sudo"
else
  die "на плате нет sudo — войдите как root или поставьте sudo (su -c 'apt-get install -y sudo && usermod -aG sudo $remote_user')"
fi

# До установки, а не посреди неё: первая плата стенда упала на середине обновления
# ядра (поддельная SD-карта «250 ГБ», ext4 ушла в read-only), а у статического
# адреса Armbian не было DNS — ни пакетов, ни NTP.
read -r board_epoch root_ro dns_ok fs_errors card < <(ssh "${SSH_OPTS[@]}" "$TARGET" \
  'echo "$(date +%s) $(findmnt -no OPTIONS / | grep -qE "(^|,)(ro|emergency_ro)(,|$)" && echo yes || echo no) $(getent hosts deb.debian.org >/dev/null && echo yes || echo no) $(dmesg 2>/dev/null | grep -c "EXT4-fs error") $(cat /sys/block/mmcblk0/device/name 2>/dev/null || echo -)"')
[[ "$root_ro" == no ]] || die "корневая файловая система платы — только чтение: карта выдаёт ошибки. Замените карту (настоящую, проверенную f3 или H2testw) и перепрошейте"
[[ "$fs_errors" == 0 ]] || die "в журнале ядра платы ошибки ext4 ($fs_errors) — карта повреждена или поддельная. Замените карту и перепрошейте"
[[ "$dns_ok" == yes ]] || die "плата не находит deb.debian.org — нет DNS. Статический адрес Armbian: добавьте nameservers в /etc/netplan/*.yaml и netplan apply"
drift=$(( $(date +%s) - board_epoch ))
(( ${drift#-} < 300 )) || die "часы платы расходятся с ПК на $(( ${drift#-} / 60 )) мин — нужен NTP: timedatectl set-ntp true (и DNS, см. выше)"
echo "  карта: $card; сеть, часы, файловая система — в порядке"

if [[ "$SKIP_BUILD" == true ]]; then
  step "Пакет: последний собранный"
  PACKAGE=$(ls -t dist-release/reflex-0.0.0-dev.*.tar.gz 2>/dev/null | head -n 1 || true)
  [[ -n "$PACKAGE" ]] || die "в dist-release/ нет пакета стенда — запустите без --skip-build"
  VERSION=$(basename "$PACKAGE" .tar.gz)
  VERSION=${VERSION#reflex-}
else
  VERSION="0.0.0-dev.$(date +%Y%m%d.%H%M%S)"
  step "Пакет $VERSION из рабочей копии (Docker, arm64 — несколько минут)"
  ./deploy/release/build-release.sh "$VERSION" --key "$RELEASE_KEY" --worktree --docker
  PACKAGE="dist-release/reflex-$VERSION.tar.gz"
fi

step "Копирование на плату"
ssh "${SSH_OPTS[@]}" "$TARGET" "rm -rf $REMOTE_STAGE && mkdir -p $REMOTE_STAGE && chmod 700 $REMOTE_STAGE"
scp "${SSH_OPTS[@]}" -q "$PACKAGE" "$PACKAGE.sha256" "$PACKAGE.sig" "$RELEASE_PUBLIC" "$TOKEN_FILE" \
  deploy/dev/board-install.sh "$TARGET:$REMOTE_STAGE/"

step "Выдача ключей лицензий (на ПК, 127.0.0.1:$VENDOR_PORT)"
bun packages/server/src/modules/license/cli/vendor-server.ts \
  --host 127.0.0.1 --port "$VENDOR_PORT" --token-file "$TOKEN_FILE" > /dev/null &
vendor_pid=$!
trap 'kill "$vendor_pid" 2>/dev/null || true' EXIT
for _ in $(seq 1 20); do
  curl -s "http://127.0.0.1:$VENDOR_PORT/health" &>/dev/null && break
  sleep 0.5
done
curl -s "http://127.0.0.1:$VENDOR_PORT/health" &>/dev/null || die "vendor-server.ts не запустился (порт $VENDOR_PORT занят?)"

board=${TARGET#*@}
mkdir -p "$KEYS/boards"
LOG="$KEYS/boards/$board.log"
step "Установка на плате (пароль sudo — если спросит)"
# -tt: пароль sudo вводится в терминал; -R: плата ходит на 127.0.0.1:19000 → ПК.
if ! ssh "${SSH_OPTS[@]}" -tt -o ExitOnForwardFailure=yes -R "$VENDOR_PORT:127.0.0.1:$VENDOR_PORT" "$TARGET" \
  "$SUDO bash $REMOTE_STAGE/board-install.sh $REMOTE_STAGE $VERSION $LICENSE_PUBLIC_KEY 127.0.0.1:$VENDOR_PORT $TIMEZONE" \
  | tee -a "$LOG"; then
  die "установка на плате не удалась — вывод выше и в $LOG"
fi

step "Готово"
echo "  Интерфейс: https://$board/  (сертификат самоподписанный — браузер предупредит)"
echo "  Код настройки и ключ копий — в паспорте выше и в $LOG"
echo "  Обновить после правок: ./deploy/dev/deploy-board.sh $TARGET"
