/**
 * Только для разработки: итог задачи Claude Code — в очередь моста, не в сеть.
 *
 *   Stop-хук в .claude/settings.local.json: bun scripts/dev-tg-notify.ts (JSON хука на stdin)
 *   Вручную:                                echo "текст" | bun scripts/dev-tg-notify.ts
 *
 * Получатель — DEV_NOTIFY_TG_CHAT_ID из .env; не задан — скрипт молчит. Токен бота
 * скрипту не нужен: доставляет постоянный процесс `bun run dev:tg`. Очистка не
 * удалась — в outbox ничего не пишется, в audit остаётся причина.
 */
import { enqueueOutgoing } from './dev-tg/outbox';
import { RedactError } from './dev-tg/redact';
import { envFilePath, openStore, statePath } from './dev-tg/store';

interface HookInput {
  transcript_path?: string;
  last_assistant_message?: string;
  session_id?: string;
}

function parseHookInput(raw: string): HookInput | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object' && ('transcript_path' in value || 'last_assistant_message' in value)) {
      return value as HookInput;
    }
  } catch {
    // Не JSON — обычный текст из ручного запуска.
  }
  return null;
}

/** Последний текст основного диалога; записи подагентов и вызовы инструментов пропускаются. */
async function lastAssistantText(transcriptPath: string): Promise<string> {
  const lines = (await Bun.file(transcriptPath).text()).split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line?.includes('"assistant"')) continue;
    try {
      const entry = JSON.parse(line) as {
        type?: string;
        isSidechain?: boolean;
        message?: { content?: Array<{ type?: string; text?: string }> };
      };
      if (entry.type !== 'assistant' || entry.isSidechain) continue;
      const text = (entry.message?.content ?? [])
        .filter((block) => block.type === 'text' && block.text)
        .map((block) => block.text)
        .join('\n')
        .trim();
      if (text) return text;
    } catch {
      // Последняя строка могла быть дописана не до конца.
    }
  }
  return '';
}

async function readText(raw: string, hook: HookInput | null): Promise<string> {
  if (!hook) return raw;
  if (hook.last_assistant_message?.trim()) return hook.last_assistant_message.trim();
  return hook.transcript_path ? lastAssistantText(hook.transcript_path) : '';
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') return;
  const chatId = process.env.DEV_NOTIFY_TG_CHAT_ID;
  if (!chatId) return;
  const raw = (await Bun.stdin.text()).trim();
  const hook = parseHookInput(raw);
  const text = await readText(raw, hook);
  if (!text) return;

  const store = openStore(statePath());
  try {
    enqueueOutgoing(store, {
      chatId,
      text,
      envFile: envFilePath(),
      session: {
        source: hook ? 'hook' : 'manual',
        sessionKey: hook?.session_id ?? null,
        transcriptPath: hook?.transcript_path ?? null,
      },
    });
  } finally {
    store.close();
  }
}

try {
  await main();
} catch (error) {
  // Текст только своего отказа: чужое сообщение может содержать секрет или URL.
  console.error(error instanceof RedactError ? 'dev-tg-notify: redact failed' : 'dev-tg-notify: failed');
  process.exitCode = 1;
}
