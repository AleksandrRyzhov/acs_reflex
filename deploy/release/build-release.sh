#!/usr/bin/env bash
#
# Сборка выпуска (шаг 84) — у вендора, на эталонном устройстве или машине той
# же архитектуры (arm64): зависимости ставятся под неё, и пакет обновления не
# требует интернета у заказчика.
#
#   ./deploy/release/build-release.sh 1.2.0 --key ~/reflex-keys/release-private.pem
#   ./deploy/release/build-release.sh 1.2.0 --key release-private.pem --docker
#
# --docker — на ПК любой архитектуры (Windows с Docker Desktop, Linux x86): сборка
# идёт в контейнере oven/bun той же версии под linux/arm64 (эмуляция QEMU, на ПК
# разработки — 3 минуты). Нужна и для плат с 1 ГБ: собрать клиент на них не хватит памяти
# (ADR-0039). Подпись и сумма — на ПК: закрытый ключ в контейнер не попадает.
#
# --worktree — пакет тестового стенда (deploy/dev/deploy-board.sh): рабочая копия
# как есть, с незакоммиченным и новыми файлами (кроме .gitignore), без раздела в
# CHANGELOG.md. Заказчику такой пакет не отдаётся.
#
# Ключ выпусков — Ed25519, свой, не лицензионный (разные задачи — разные ключи):
#
#   openssl genpkey -algorithm ed25519 -out release-private.pem
#   openssl pkey -in release-private.pem -pubout -out release-public.pem
#
# Открытый ключ кладёт на устройства build-image.sh (/etc/reflex/release-public.pem),
# закрытый — только у вендора, как и ключ лицензий.
#
# Результат — dist-release/:
#   reflex-1.2.0.tar.gz          код из коммита HEAD, собранный клиент, клиент Prisma,
#                                зависимости без dev (CLI prisma — для миграций)
#   reflex-1.2.0.tar.gz.sha256   контрольная сумма
#   reflex-1.2.0.tar.gz.sig      подпись суммы ключом выпусков
#
# Ставится на устройстве deploy/update/reflex-update.sh. Перед выпуском — запись
# в CHANGELOG.md: что изменилось и нужна ли полная перезаливка терминалов.
set -euo pipefail

BUN_VERSION=1.4.2

# Зависимости и клиент в каталоге $1 → пакет $2. Во временном каталоге, а не в
# смонтированном: в режиме --docker тысячи файлов node_modules через монтирование
# Windows — это минуты.
build_package() {
  local source="$1" out="$2" build
  build=$(mktemp -d)
  cp -a "$source" "$build/reflex"
  cd "$build/reflex"
  echo "== Зависимости и сборка клиента =="
  bun install --frozen-lockfile
  bun run build
  (cd packages/server && bunx --bun prisma generate)

  echo "== Только зависимости для работы =="
  rm -rf node_modules packages/*/node_modules
  bun install --frozen-lockfile --production

  tar -C "$build" -czf "$out" reflex
  cd /
  rm -rf "$build"
}

# Внутренний режим: так скрипт вызывает сам себя в контейнере (--docker).
if [[ "${1:-}" == --build-only ]]; then
  build_package "$2" "$3"
  exit 0
fi

VERSION="${1:-}"
KEY=""
DOCKER=false
WORKTREE=false
shift || true
while [[ $# -gt 0 ]]; do
  case "$1" in
    --key) KEY="$2"; shift 2 ;;
    --docker) DOCKER=true; shift ;;
    --worktree) WORKTREE=true; shift ;;
    *) echo "Неизвестный аргумент: $1" >&2; exit 2 ;;
  esac
done

if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]]; then
  echo "Укажите версию: build-release.sh 1.2.0 --key release-private.pem" >&2
  exit 2
fi
[[ -f "$KEY" ]] || { echo "Нет закрытого ключа выпусков: --key <файл>" >&2; exit 2; }

ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"
# Выпуск — ровно коммит: незакоммиченное в пакет не попадёт, и это должно быть видно.
if [[ "$WORKTREE" == false ]] && { ! git diff --quiet || ! git diff --cached --quiet; }; then
  echo "В рабочей копии есть незакоммиченные изменения — выпуск собирается из HEAD, закоммитьте их" >&2
  exit 1
fi
if [[ "$WORKTREE" == false ]] && ! grep -q "## \[$VERSION\]" CHANGELOG.md; then
  echo "В CHANGELOG.md нет раздела [$VERSION] — опишите выпуск" >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
app="$work/reflex"
mkdir -p "$app"
revision=$(git rev-parse HEAD)
if [[ "$WORKTREE" == true ]]; then
  # Отслеживаемые и новые файлы без игнорируемых; удалённые, но ещё не
  # закоммиченные, tar пропускает (--ignore-failed-read).
  git ls-files -z -co --exclude-standard --deduplicate \
    | tar --null -T - --ignore-failed-read -cf - 2>/dev/null | tar -x -C "$app"
  if ! git diff --quiet HEAD || [[ -n "$(git ls-files -o --exclude-standard)" ]]; then
    revision="$revision-dirty"
  fi
else
  git archive HEAD | tar -x -C "$app"
fi

cd "$app"
# Версия — в пакет сервера: её показывают health и раздел «Система».
sed -i -E "0,/\"version\": *\"[^\"]*\"/s//\"version\": \"$VERSION\"/" packages/server/package.json
grep -q "\"version\": \"$VERSION\"" packages/server/package.json || { echo "Не удалось вписать версию" >&2; exit 1; }
echo "$revision" > REVISION
cd "$ROOT"

out="$ROOT/dist-release"
mkdir -p "$out"
name="reflex-$VERSION.tar.gz"
if [[ "$DOCKER" == true ]]; then
  # Git Bash подменяет пути вида /work в аргументах — MSYS_NO_PATHCONV; путь
  # для -v — виндовый (cygpath). На Linux — свой uid, иначе файлы будут root.
  host_path() { if command -v cygpath &>/dev/null; then cygpath -w "$1"; else printf '%s' "$1"; fi; }
  user=()
  command -v cygpath &>/dev/null || user=(--user "$(id -u):$(id -g)")
  MSYS_NO_PATHCONV=1 docker run --rm --platform linux/arm64 "${user[@]}" -e HOME=/tmp \
    -v "$(host_path "$work"):/work" -v "$(host_path "$ROOT/deploy/release"):/release:ro" \
    "oven/bun:$BUN_VERSION" bash /release/build-release.sh --build-only /work/reflex /work/package.tar.gz
  mv "$work/package.tar.gz" "$out/$name"
else
  build_package "$app" "$out/$name"
fi
(cd "$out" && sha256sum "$name" > "$name.sha256")
openssl pkeyutl -sign -inkey "$KEY" -rawin -in "$out/$name.sha256" -out "$out/$name.sig"

echo
echo "Готово: $out/$name ($(du -h "$out/$name" | cut -f1))"
echo "На устройство — все три файла рядом, затем:"
echo "  sudo /opt/reflex/deploy/update/reflex-update.sh /путь/$name"
