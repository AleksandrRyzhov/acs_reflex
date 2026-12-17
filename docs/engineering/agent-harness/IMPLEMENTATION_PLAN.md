# План реализации Cursor-workflow Agent Harness

Статус: рабочий план первой версии. Это не отчёт о готовности. Проверенным считается только то, у чего есть команда и exit code.

## Текущее состояние

Код Harness лежит в `scripts/agent-harness/` и уже находится в незамёрженном стеке PR, а не в `main`.

Открытый стек (база → вершина):

1. PR #9 `feat/agent-harness-runtime` — durable SQLite task state.
2. PR #10 `feat/agent-harness-codex-adapter` — Codex CLI adapter.
3. PR #11 `feat/agent-harness-worktrees` — linked worktrees.
4. PR #12 `feat/agent-harness-orchestrator` — последовательный orchestrator.
5. PR #26 `feat/agent-harness-tool-gateway-v2` — MCP Tool Gateway.
6. PR #29 `feat/agent-harness-final-hardening-verify` — изоляция, exact file scope, CI-bound acceptance. Это текущая база.

Промежуточные PR #13–#28 в основном закрыты как superseded; их поведение нужно читать по коду вершины, а не по тексту закрытых описаний. Новая работа ответвляется от вершины стека и не переписывает runtime, store, gateway и Codex adapter.

Уже есть и покрыто тестами:

- реляционный SQLite (`bun:sqlite`), lease, heartbeat, восстановление протухшей lease, append-only `harness_events`;
- линейный граф Discovery → Specification → Planning → Test Design → Implementation → Integration → Review → QA → Acceptance;
- Codex adapter с обязательным MCP gateway, read-only shell и запретом `--yolo`;
- file policy: default deny, exact-file scope, запрет секретов, миграций, production и правок самого Harness;
- приёмка legacy-задачи только после GitHub CI evidence и без merge.

Нет, хотя документы иногда описывают это как следующий шаг:

- адаптера Cursor и честной записи модели;
- grill-интервью, доменной модели, отдельного утверждения спецификации человеком;
- стадий RED и GREEN, которые сами запускают тесты;
- ролей Domain Modeling, Specification, Security Review и детерминированного TDD runner;
- ограничения «одна активная задача»;
- технического запрета merge в `main` для агента Cursor.

Конфликтов двух реализаций store/gateway нет: дублировать их нельзя. Ограничение Windows: `GitWorktreeManager` и host policy завязаны на POSIX UID и `/etc/acs-agent-harness/isolation.json`. На этой машине Codex `run` честно не запускается. Cursor-путь не должен притворяться, что эта проверка пройдена.

## Целевая архитектура

Один runtime. Два workflow в том же `TaskStore`:

- `legacy` — нынешний Codex-граф. Существующие тесты и PR #29 не меняют смысл.
- `cursor-v1` — пользовательский путь первой версии. Одна активная задача на базу.

Provider-neutral ядро: стадии, права, артефакты, approvals, audit, TDD-классификация, repair. Codex и Cursor — адаптеры запуска роли. Общая логика не копируется в `.cursor/rules`.

Граф `cursor-v1`:

`discovery → grill → domain_modeling → specification → spec_approval → planning → test_design → red_verification → implementation → green_verification → refactor → integration → review → security_review → qa → acceptance`

`spec_approval` и `acceptance` завершает только человек. Агентский `complete` эти стадии не закрывает. Grill может много раз вернуть один вопрос, не сжигая лимит repair. RED/GREEN выполняет orchestrator командой `bun test <файлы из плана>`, без shell у агента. Запись файлов из ответа модели применяется только после `authorizeFileAccess`.

Модели задаются только в `scripts/agent-harness/model-config.ts`.

Каталог `agent --list-models` на машине разработки 2026-12-17:

- оркестратор: `grok-4.7-high` (идентификатора `xai/grok-4.7` в Cursor CLI нет);
- субагенты: `auto` — это реальный id CLI, не выдуманный slug.

IDE не даёт репозиторию закрепить модель уже открытого чата. Фактическая модель записывается только если CLI JSON или hook её сообщил. Иначе поле остаётся пустым.

## Gap, который закрывает первая версия

- Конфиг моделей и argv Cursor adapter без `--force` и `--yolo`.
- Workflow `cursor-v1`, human gates, одна активная задача, журнал проверок и запусков модели.
- Классификация RED/GREEN по реальному exit code `bun test`.
- Hook policy: deny секретов, записи вне scope при lease, `git merge`, force-push и push в `main`.
- Skill оркестратора и CLI `feature`, `answer`, `approve-spec`, `approve-result`.
- Приёмочный прогон на временном git-репозитории, без продуктового кода ACS и без merge.

Осознанно не входит в первую версию: параллельные независимые задачи, OS-user/VM sandbox на Windows, production deploy, миграции, команды устройствам, auto-merge, подмена legacy CI-acceptance.

## Порядок

1. Красный тест контракта стадий `cursor-v1`.
2. Расширение `TaskStore` (схема v3) без ломки `legacy`.
3. Протокол стадий, TDD runner, Cursor adapter, policy.
4. Orchestrator `cursor-v1` и CLI.
5. Hook и skill.
6. Приёмочный сценарий `sum` во временном репозитории.
7. Типчек и `bun test scripts/agent-harness`.

## Критерии приёмки первой версии

Смотри сценарии 1–18 в задании. Для этой поставки доказательством служит приёмочный тест временного репозитория плюс отдельные тесты policy/adapter. Живой вызов модели не считается выполненным, пока нет exit code процесса `agent`.

## Риски

- Hooks Cursor при `failClosed` блокируют инструменты агента, если `bun` недоступен в PATH процесса hook. Скрипт должен быть коротким и всегда печатать валидный JSON.
- `--force` у Cursor CLI является алиасом `--yolo`. Первая версия его не передаёт. Запись идёт текстом `FILE_WRITE` и проверяется gateway-функцией. Это слабее отдельной VM.
- Hook не видит запись, которую процесс orchestrator делает сам. Поэтому orchestrator обязан вызывать `authorizeFileAccess` и не получает произвольный shell от модели.
- Субагент Task в основном окне IDE не переносится в worktree автоматически. Поддержанный запуск роли — `agent` с `--workspace` на worktree.
- `GitWorktreeManager` на Windows не доказывает mode `0700`. POSIX-проверка на Linux остаётся. На Windows prepare может требовать отдельной доработки; приёмочный тест использует временный репозиторий и `attachWorktree`.
- Навык Superpowers как плагин в этой сессии не установлен. TDD и проверка до заявления о готовности выполняются вручную. Навыки Matt Pocock ставятся отдельно и не заменяют ACS skills.
