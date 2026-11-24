/**
 * PreToolUse-хук Claude Code (.claude/settings.json): останавливает действия,
 * которые правила проекта запрещают, — вместо строк в AGENTS.md, которые агент
 * может не дочитать.
 *
 *   Read   docs/plan/archive/** и docs/plan/BACKLOG.md без `limit` — отказ:
 *          эти файлы читают поиском или частью (корневой AGENTS.md, «Беречь контекст»).
 *   Bash / PowerShell   запуск `prisma@latest` (latest — это 8.x, ADR-0001) и
 *          `prisma db push` (схема меняется только миграциями) — отказ.
 *
 * Вход — JSON вызова инструмента на stdin, выход — решение в stdout. Любая
 * ошибка самого хука — код 0 без вывода: сломанный хук не должен останавливать работу.
 */
interface HookInput {
  tool_name?: string;
  tool_input?: { file_path?: string; limit?: number; command?: string };
}

const WHOLE_READ_FORBIDDEN = [/\/docs\/plan\/archive\//, /\/docs\/plan\/backlog\.md$/];
const RUNNER = String.raw`(?:bunx|npx|bun\s+x|pnpm\s+dlx)\s+(?:--bun\s+)?`;
const FORBIDDEN_COMMANDS: { pattern: RegExp; reason: string }[] = [
  {
    pattern: new RegExp(`${RUNNER}prisma@latest`),
    reason: 'prisma@latest — это 8.x (ADR-0001). Команда: cd packages/server && bunx --bun prisma <команда>',
  },
  {
    pattern: new RegExp(`${RUNNER}prisma(?:@\\S+)?\\s+db\\s+push`),
    reason: 'db push запрещён: схема меняется только через prisma migrate dev (скилл db-migration)',
  },
];

function deny(reason: string): void {
  console.log(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
    }),
  );
}

function check(input: HookInput): void {
  const tool = input.tool_name;
  const args = input.tool_input ?? {};
  if (tool === 'Read' && typeof args.file_path === 'string') {
    const path = args.file_path.replaceAll('\\', '/').toLowerCase();
    if (args.limit === undefined && WHOLE_READ_FORBIDDEN.some((pattern) => pattern.test(path))) {
      deny('Этот файл целиком не читают: найди нужное место через Grep и читай его с offset и limit');
    }
    return;
  }
  if ((tool === 'Bash' || tool === 'PowerShell') && typeof args.command === 'string') {
    const hit = FORBIDDEN_COMMANDS.find(({ pattern }) => pattern.test(args.command!));
    if (hit) deny(hit.reason);
  }
}

try {
  check(JSON.parse(await Bun.stdin.text()) as HookInput);
} catch {
  // Не наш вход — пропускаем.
}
