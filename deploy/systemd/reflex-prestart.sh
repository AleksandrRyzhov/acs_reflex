#!/usr/bin/env bash
#
# Подготовка запуска сервера — ExecStartPre юнита reflex-server, от root («+»):
#
#   1. профиль памяти платы (ADR-0039): настройки базы, переменные сервера
#      (/run/reflex/memory.env — EnvironmentFile юнита) и MemoryHigh/MemoryMax
#      юнита. Выбирается при каждом запуске: карту можно переставить в плату с
#      другим объёмом памяти;
#   2. база — с ожиданием её проверки готовности (pg_isready в
#      docker-compose.yml), а не «sleep 5» наугад.
#
# От root: пользователь reflex не состоит в группе docker (она равна root).
set -euo pipefail

# Каталог приложения — тот, где лежит скрипт: install_system_files подставляет
# в юнит APP_DIR вместо /opt/reflex.
REFLEX_DIR="${REFLEX_DIR:-$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)}"
export REFLEX_DIR

# shellcheck source=../lib/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../lib/common.sh"

apply_memory_profile --server
compose up -d --wait --wait-timeout 120
