#!/usr/bin/env bash
#
# Выпуск одной командой: проверки, CHANGELOG, коммит, тег, подписанный пакет, push.
# Гайд — docs/BOARDS.md.
#
#   bun run release                 # следующая patch-версия: 1.0.3 → 1.0.4 (первая — 1.0.0)
#   bun run release minor           # 1.0.3 → 1.1.0
#   bun run release major           # 1.0.3 → 2.0.0
#   bun run release 1.2.0           # ровно эта
#   … --skip-tests                  # без typecheck и bun run test (не для заказчика)
#   … --no-push                     # коммит и тег — только локально
#
# Порядок:
#   1. рабочая копия чистая, в CHANGELOG.md есть непустой раздел [Unreleased];
#   2. bun run typecheck и bun run test (тестовые базы — docker-compose.test.yml);
#   3. [Unreleased] → [версия] — дата, новый пустой [Unreleased] сверху;
#      коммит «Выпуск X» и тег vX;
#   4. build-release.sh: пакет под arm64 (на x86 — в Docker), подпись ключом
#      licenses/private/release-private.pem → dist-release/;
#   5. git push и тег — если не --no-push.
#
# Ключ выпусков создаётся при первом bun run board (deploy-board.sh). Им же
# подписаны пакеты, которые уже стоят у заказчиков: потеряете — обновить их
# будет нечем. Резервная копия licenses/private/ — docs/BOARDS.md.
set -euo pipefail

BUMP="patch"
SKIP_TESTS=false
PUSH=true
while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-tests) SKIP_TESTS=true; shift ;;
    --no-push) PUSH=false; shift ;;
    patch|minor|major) BUMP="$1"; shift ;;
    [0-9]*) BUMP="$1"; shift ;;
    *) echo "Неизвестный аргумент: $1" >&2; exit 2 ;;
  esac
done

ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"
KEY="$ROOT/licenses/private/release-private.pem"

step() { printf '\n\033[1m== %s ==\033[0m\n' "$1"; }
die() { echo "ОШИБКА: $1" >&2; exit 1; }

step "Проверки"
[[ -f "$KEY" ]] || die "нет ключа выпусков $KEY — он создаётся первым bun run board (или восстановите из резервной копии)"
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || die "в рабочей копии незакоммиченные изменения — закоммитьте или уберите"
branch=$(git rev-parse --abbrev-ref HEAD)
[[ "$branch" == main ]] || echo "  ВНИМАНИЕ: выпуск с ветки $branch, а не main"

last=$(git tag --list 'v[0-9]*' --sort=-v:refname | head -n 1)
last=${last#v}
if [[ "$BUMP" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  VERSION="$BUMP"
elif [[ -z "$last" ]]; then
  VERSION="1.0.0"
else
  IFS=. read -r major minor patch <<< "$last"
  case "$BUMP" in
    patch) VERSION="$major.$minor.$((patch + 1))" ;;
    minor) VERSION="$major.$((minor + 1)).0" ;;
    major) VERSION="$((major + 1)).0.0" ;;
  esac
fi
git rev-parse -q --verify "refs/tags/v$VERSION" >/dev/null && die "тег v$VERSION уже есть"
echo "  прошлый выпуск: ${last:-нет}, новый: $VERSION"

# Раздел [Unreleased] — до следующего «## [»: в нём должно быть что-то, кроме пустых строк.
unreleased=$(awk '/^## \[Unreleased\]/{on=1; next} on && /^## \[/{exit} on' CHANGELOG.md | grep -c '[^[:space:]]' || true)
(( unreleased > 0 )) || die "в CHANGELOG.md пустой раздел [Unreleased] — опишите, что изменится для заказчика"

if [[ "$SKIP_TESTS" == false ]]; then
  step "Проверка типов и тесты"
  bun run typecheck
  bun run test
fi

step "CHANGELOG, коммит, тег v$VERSION"
today=$(date +%Y-%m-%d)
sed -i "0,/^## \[Unreleased\]/s//## [Unreleased]\n\n## [$VERSION] — $today/" CHANGELOG.md
grep -q "^## \[$VERSION\] — $today" CHANGELOG.md || die "не удалось переименовать раздел [Unreleased]"
git add CHANGELOG.md
git commit -q -m "Выпуск $VERSION"
git tag -a "v$VERSION" -m "Выпуск $VERSION"
echo "  коммит $(git rev-parse --short HEAD), тег v$VERSION"

step "Пакет"
if [[ "$(uname -m)" == aarch64 || "$(uname -m)" == arm64 ]] && [[ "$(uname -s)" == Linux ]]; then
  ./deploy/release/build-release.sh "$VERSION" --key "$KEY"
else
  ./deploy/release/build-release.sh "$VERSION" --key "$KEY" --docker
fi

if [[ "$PUSH" == true ]]; then
  step "Push"
  git push
  git push origin "v$VERSION"
else
  echo
  echo "Не отправлено: git push && git push origin v$VERSION"
fi

step "Готово: $VERSION"
echo "  Пакет: dist-release/reflex-$VERSION.tar.gz (+ .sha256, .sig)"
echo "  Новое изделие:     bun run board:factory root@<IP> --customer \"<заказчик>\""
echo "  Обновить изделие:  bun run board:factory reflexadmin@<IP> --customer \"<заказчик>\""
echo "  Без сети у заказчика — три файла на флешку, на плате: sudo /opt/reflex/deploy/update/reflex-update.sh /media/…/reflex-$VERSION.tar.gz"
