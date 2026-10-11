#!/usr/bin/env bash
#
# Проверка, что сервер отвечает (шаг 81) — раз в минуту по reflex-healthcheck.timer.
#
# Restart=always в юните спасает от падения процесса, но не от зависания: процесс
# жив, а запросы не обслуживаются. Здесь — три минуты без ответа подряд →
# перезапуск. 503 — сервер отвечает, но не работает база или кончается место:
# перезапуск не поможет, только строка в журнал (её видно и в health, и в
# разделе «Система»). Счётчик — в /run (tmpfs): SD-карта не изнашивается.
set -euo pipefail

URL="${REFLEX_HEALTH_URL:-http://127.0.0.1:3000/api/health}"
STATE="${REFLEX_HEALTH_STATE:-/run/reflex-healthcheck.failures}"
SYSTEMCTL="${REFLEX_SYSTEMCTL:-systemctl}"
# Сколько минут без ответа подряд — перезапуск; столько же даётся на старт.
LIMIT=3

# Сервер остановлен намеренно (обновление, восстановление, ещё не настроен) — не наше дело.
"$SYSTEMCTL" is-active --quiet reflex-server || { rm -f "$STATE"; exit 0; }

# Только что запущен — даём подняться (миграции, первая проверка лицензии).
started=$("$SYSTEMCTL" show -p ActiveEnterTimestampMonotonic --value reflex-server)
uptime_us=$(awk '{ printf "%d", $1 * 1000000 }' /proc/uptime)
if (( started > 0 && uptime_us - started < LIMIT * 60 * 1000000 )); then
  exit 0
fi

code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$URL" || true)
case "$code" in
  200)
    rm -f "$STATE"
    ;;
  503)
    rm -f "$STATE"
    echo "сервер отвечает, но работает не всё (503): база или место на диске — journalctl -u reflex-server"
    ;;
  *)
    failures=$(( $(cat "$STATE" 2>/dev/null || echo 0) + 1 ))
    echo "$failures" > "$STATE"
    echo "сервер не отвечает (код ${code:-нет}), подряд: $failures из $LIMIT"
    if (( failures >= LIMIT )); then
      rm -f "$STATE"
      echo "перезапуск reflex-server: завис"
      "$SYSTEMCTL" restart reflex-server
    fi
    ;;
esac
