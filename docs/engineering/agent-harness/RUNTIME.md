# Agent Harness Runtime — текущая реализация

## Что уже исполняется в этой ветке

В scripts/agent-harness/ находится минимальное durable ядро состояния задач:

- SQLite через встроенный в Bun bun:sqlite; новых зависимостей нет.
- Реляционные таблицы для задач, этапов, зависимостей и append-only событий.
- Фиксированный граф Discovery → Specification → Planning → Test Design → Implementation → Integration → Review → QA → Acceptance.
- Атомарный claim через BEGIN IMMEDIATE, эксклюзивная lease на задачу и heartbeat.
- Истечение lease возвращает выполнявшийся этап в pending после перезапуска/потери worker.
- Фактический exit code этапа сохраняется; успешный этап нельзя получить без completeStage(..., exitCode: 0).
- Repair loop ограничен настройкой задачи; повтор того же error code дважды переводит задачу в failed.
- События защищены SQLite triggers от UPDATE/DELETE.
- CLI поддерживает create/show/claim/heartbeat/complete/repair/cancel.
- Есть тестируемый file-policy helper: deny-by-default, read-only роли, feature-branch writes, назначенные scopes, запрет секретных/биометрических/production/migration путей и symlink escape.

## Быстрый запуск

```bash
bun run agent:task create "Implement feature: ..." feat/my-feature
bun run agent:task show <task-id>
bun run agent:task claim <task-id> worker-1
bun run agent:task heartbeat <task-id> worker-1
bun run agent:task complete <task-id> <stage-id> worker-1 0
```

По умолчанию база состояния находится в .agent-harness/state.sqlite (игнорируется Git). Другой путь задаётся через AGENT_HARNESS_DB.

Worker обязан обновлять lease, пока работает. Если процесс умер, следующий worker сможет забрать задачу после истечения lease. complete принимает только числовой exit code и короткий машинный error code; сырой stdout/stderr и секреты в базу состояния не записываются.

## Чего эта версия пока НЕ делает

Это durable task-state engine, а не завершённый автономный агентный runtime:

- Не запускает LLM роли и не содержит провайдерных адаптеров Cursor / Claude Code / Codex.
- Не создаёт git worktrees и не назначает/проверяет ownership файлов.
- File-policy helper пока не встроен в OS-level filesystem boundary: агент, запущенный вне доверенного runner, может обойти его прямым доступом к файловой системе.
- Не исполняет команды через полноценный OS sandbox и не изолирует сеть/секреты.
- Не является Tool Gateway и пока не может запретить агенту обойти CLI и вызвать локальную оболочку напрямую.
- Не создаёт независимых Reviewer/QA процессов автоматически; только хранит этапы и worker lease.
- Не предоставляет human-approval UI/flow для migrations, production, deployment и устройств.

До появления проверенного sandbox/Tool Gateway нельзя считать эту версию достаточной для автономного запуска агента с доступом к рабочей машине. Использовать ядро пока можно для хранения состояния и ручного/внешнего worker orchestration в безопасной среде.

## Следующие обязательные компоненты

1. Tool Gateway с deny-by-default, ролью, file scopes и allowlist команд.
2. OS-level sandbox: отдельный worktree, ограниченные mounts, network policy, resource limits и отсутствие production secrets.
3. Provider adapter для выбранного агентского CLI/API, с подтверждением фактических tool calls и exit codes.
4. Independent reviewer/QA adapters, read-only permissions и evidence binding к commit SHA.
5. Durable approvals, привязанные к точному действию, устройству/окружению, параметрам, expiry и одноразовому использованию.
6. Recovery/lease tests, parallel task tests, sandbox escape tests, secret-redaction tests.
7. Пилотная функция в отдельной ветке и human acceptance.

Никакой PR не сливается автоматически. Production, миграции и реальные команды терминалам остаются human-gated.