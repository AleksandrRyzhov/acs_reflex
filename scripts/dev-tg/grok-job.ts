/**
 * Заявка Claude на Grok: строка в tasks, процесс не запускается.
 *
 *   bun scripts/dev-tg/grok-job.ts --model <модель> --title <заголовок> [--dir <клон>] [--state <база>]
 * Текст заявки — stdin.
 */
import { openStore, statePath, type DevTgStore } from './store';

export function submitGrokJob(
  store: DevTgStore,
  job: { title: string; body: string; model: string | null; workspace: string | null },
): number {
  return store.insertQueuedTask({
    kind: 'grok',
    title: job.title,
    body: job.body,
    sessionKey: null,
    workspace: job.workspace,
    model: job.model,
  });
}

function option(name: string): string | null {
  const index = process.argv.indexOf(name);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) return null;
  return value;
}

function titleOf(text: string): string {
  const line = text.split('\n').find((item) => item.trim())?.trim() ?? 'без заголовка';
  return line.length > 120 ? line.slice(0, 120) : line;
}

async function main(): Promise<number> {
  const body = (await new Response(Bun.stdin.stream()).text()).trim();
  if (!body) {
    console.error('dev-tg: job body is empty');
    return 1;
  }
  const store = openStore(option('--state') ?? statePath());
  try {
    const id = submitGrokJob(store, {
      title: option('--title') ?? titleOf(body),
      body,
      model: option('--model'),
      workspace: option('--dir') ?? process.env.DEV_TG_GROK_DIR ?? null,
    });
    console.log(`В очереди #${id}, номер ${store.queueNumber(id)}`);
    return 0;
  } finally {
    store.close();
  }
}

if (import.meta.main) {
  process.exit(await main());
}
