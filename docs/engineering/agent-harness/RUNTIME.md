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
- CLI поддерживает create/show/prepare/claim/heartbeat/complete/repair/cancel.
- GitWorktreeManager создаёт отдельную feature branch и linked worktree от проверенного full commit SHA; main checkout не переключается. Путь worktree хранится в task state.
- Есть тестируемый file-policy helper: deny-by-default, read-only роли, feature-branch writes, назначенные scopes, запрет секретных/биометрических/production/migration путей и symlink escape.

## Быстрый запуск

```bash
bun run agent:task create "Implement feature: ..." feat/my-feature
bun run agent:task show <task-id>
bun run agent:task prepare <task-id> <repository-root> <base-commit-sha>
bun run agent:task claim <task-id> worker-1
bun run agent:task heartbeat <task-id> worker-1
bun run agent:task complete <task-id> <stage-id> worker-1 0
```

По умолчанию база состояния находится в .agent-harness/state.sqlite (игнорируется Git). Другой путь задаётся через AGENT_HARNESS_DB.

Worker обязан обновлять lease, пока работает. Если процесс умер, следующий worker сможет забрать задачу после истечения lease. complete принимает только числовой exit code и короткий машинный error code; сырой stdout/stderr и секреты в базу состояния не записываются.

## Codex CLI adapter (первый provider)

В scripts/agent-harness/codex-adapter.ts добавлен adapter для Codex CLI:

- Проверяет, что запуск идёт в отдельном Git worktree (файл .git), а не в основном checkout.
- Explorer / Architect / Planner / Reviewer / QA Verifier / Acceptance запускаются с read-only sandbox.
- Test Engineer / Implementation / Integration запускаются с workspace-write sandbox.
- Всегда задаются --ask-for-approval never, --ignore-user-config, --ephemeral и --json.
- Не используются --yolo, danger-full-access, --trust, user MCP servers или network enablement.
- stdout/stderr агента не передаются оркестратору; сохраняется только final message с базовой redaction.
- CODEX_HOME должен быть отдельным каталогом с правами 0700 и отдельной учётной записью Codex.

### Обязательная изоляция хоста

Codex sandbox ограничивает команды и запись, но нельзя считать его защитой от чтения произвольных файлов хоста. Поэтому adapter предназначен только для отдельного OS-пользователя/VM, у которого нет production secrets, SSH keys, cloud credentials, доступов к БД/устройствам или личных файлов. В его CODEX_HOME должна находиться только отдельная учётная запись Codex. В worktree не копировать .env и любые секреты. Если такой изоляции нет — не запускать автономные worker-ы.

Официальные параметры CLI и sandbox:
- https://learn.chatgpt.com/docs/cli/reference
- https://learn.chatgpt.com/docs/agent-approvals-security

Это provider adapter, но не полный Orchestrator: worktree создаётся отдельной командой prepare; автоматическая генерация prompts/artifacts, последовательный запуск всех этапов и контроль acceptance пока не реализованы.

## Чего эта версия пока НЕ делает

Это durable task-state engine, а не завершённый автономный агентный runtime:

- Не запускает LLM роли автоматически; есть только ручной вызов Codex adapter. Адаптеров Cursor и Claude Code пока нет.
- Создаёт отдельные git worktrees, но пока не назначает и не enforce-ит file ownership между параллельными агентами.
- File-policy helper пока не встроен в OS-level filesystem boundary: агент, запущенный вне доверенного runner, может обойти его прямым доступом к файловой системе.
- Codex worker использует native read-only/workspace-write sandbox без network enablement, но это не заменяет отдельного OS user/VM и не гарантирует изоляцию чтения файлов хоста.
- Не является полным Tool Gateway: file-policy helper пока не встроен в реальную границу файловой системы и не может запретить обход прямым вызовом инструментов вне Codex sandbox.
- Не создаёт независимых Reviewer/QA процессов автоматически; только хранит этапы и worker lease.
- Не предоставляет human-approval UI/flow для migrations, production, deployment и устройств.

До появления проверенного sandbox/Tool Gateway нельзя считать эту версию достаточной для автономного запуска агента с доступом к рабочей машине. Использовать ядро пока можно для хранения состояния и ручного/внешнего worker orchestration в безопасной среде.

## Следующие обязательные компоненты

1. Автоматический lifecycle runner: генерация stage prompts, запуск Codex adapter, heartbeat, проверка артефактов и переходы state machine.
2. Tool Gateway: реальное применение file-policy, allowlist команд, redaction и запрет прямого обхода gateway.
3. Отдельный OS user/VM, ограниченные mounts, network policy, resource limits и отсутствие production secrets; проверить sandbox escape.
4. Independent Reviewer/QA процессы с read-only permissions и evidence binding к commit SHA.
5. Durable approvals, привязанные к точному действию, устройству/окружению, параметрам, expiry и одноразовому использованию.
6. Recovery/lease tests, parallel task tests, sandbox escape tests, secret-redaction tests.
7. Пилотная функция в отдельной ветке и human acceptance.

Никакой PR не сливается автоматически. Production, миграции и реальные команды терминалам остаются human-gated.