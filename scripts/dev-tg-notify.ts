/**
 * Только для разработки: итог задачи Claude Code — разработчику в Telegram.
 *
 *   Stop-хук в .claude/settings.local.json: bun scripts/dev-tg-notify.ts (JSON хука на stdin)
 *   Вручную:                                echo "текст" | bun scripts/dev-tg-notify.ts
 *
 * Получатель — DEV_NOTIFY_TG_CHAT_ID из .env; не задан — скрипт молчит. Бот — тот же, что у
 * рассылок: токен читается из базы разработки и расшифровывается как на сервере, в открытом виде
 * нигде не лежит. В ошибки не попадают ни токен, ни адрес запроса: в нём токен.
 */
import { SQL } from 'bun';
import { MasterKeyCipher } from '../packages/server/src/common/crypto/master-key-cipher';

/** Предел Telegram — 4096 символов; разметка в счёт не идёт, но оставляем запас. */
const MAX_CHUNK = 3800;
const REQUEST_TIMEOUT_MS = 15_000;

interface HookInput {
  transcript_path?: string;
  last_assistant_message?: string;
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

async function readText(): Promise<string> {
  const raw = (await Bun.stdin.text()).trim();
  const hook = parseHookInput(raw);
  if (!hook) return raw;
  if (hook.last_assistant_message?.trim()) return hook.last_assistant_message.trim();
  return hook.transcript_path ? lastAssistantText(hook.transcript_path) : '';
}

async function readBotToken(): Promise<string> {
  const masterKey = process.env.PIN_MASTER_KEY;
  const databaseUrl = process.env.DATABASE_URL;
  if (!masterKey || !databaseUrl) throw new Error('PIN_MASTER_KEY or DATABASE_URL is not set');
  // `?schema=` понимает только Prisma: Bun передал бы его в Postgres как настройку сессии.
  const sql = new SQL(databaseUrl.split('?')[0] as string);
  try {
    const rows: Array<{
      token_nonce: Uint8Array;
      token_cipher: Uint8Array;
      token_tag: Uint8Array;
      token_key_id: string;
    }> = await sql`SELECT token_nonce, token_cipher, token_tag, token_key_id
                   FROM telegram_bot WHERE id = 1 AND token_cipher IS NOT NULL`;
    const row = rows[0];
    if (!row) throw new Error('Telegram bot token is not configured in the dev database');
    return new MasterKeyCipher(masterKey, 'telegram').decrypt('telegram-bot', {
      nonce: row.token_nonce,
      ciphertext: row.token_cipher,
      tag: row.token_tag,
      keyId: row.token_key_id,
    });
  } finally {
    await sql.close();
  }
}

/** Режет по строкам; блок кода на границе закрывается и открывается заново, чтобы разметка не ломалась. */
function splitIntoChunks(text: string): string[] {
  const chunks: string[] = [];
  let current = '';
  let inFence = false;
  const flush = () => {
    if (!current.trim()) return;
    chunks.push(inFence ? `${current}\n\`\`\`` : current);
    current = inFence ? '```' : '';
  };
  for (const whole of text.split('\n')) {
    let line = whole;
    while (line.length > MAX_CHUNK) {
      flush();
      current += `${current ? '\n' : ''}${line.slice(0, MAX_CHUNK)}`;
      line = line.slice(MAX_CHUNK);
    }
    if (current.length + line.length + 1 > MAX_CHUNK) flush();
    current += `${current ? '\n' : ''}${line}`;
    if (line.trimStart().startsWith('```')) inFence = !inFence;
  }
  flush();
  return chunks;
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function inlineToHtml(text: string): string {
  // Нечётные куски — содержимое `кода`: внутри него разметка не разбирается.
  return text
    .split('`')
    .map((part, index) => {
      if (index % 2 === 1) return `<code>${escapeHtml(part)}</code>`;
      return escapeHtml(part)
        .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
        .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label: string, url: string) => {
          return `<a href="${url.replaceAll('"', '&quot;')}">${label}</a>`;
        })
        // Ссылки на файлы проекта на телефоне не открыть — остаётся подпись.
        .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1');
    })
    .join('');
}

/** Широкая таблица в Telegram не читается: каждая строка становится пунктом. */
function tableRowToHtml(line: string, isHeader: boolean): string {
  const cells = line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => inlineToHtml(cell.trim()));
  return isHeader ? `<b>${cells.join(' · ')}</b>` : `• ${cells.join(' — ')}`;
}

function markdownToHtml(markdown: string): string {
  const out: string[] = [];
  const code: string[] = [];
  let inFence = false;
  let inTable = false;
  for (const line of markdown.split('\n')) {
    if (line.trimStart().startsWith('```')) {
      if (inFence) {
        out.push(`<pre>${escapeHtml(code.join('\n'))}</pre>`);
        code.length = 0;
      }
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      code.push(line);
      continue;
    }
    if (line.trimStart().startsWith('|')) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
      out.push(tableRowToHtml(line, !inTable));
      inTable = true;
      continue;
    }
    inTable = false;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      out.push(`<b>${inlineToHtml((heading[1] ?? '').replaceAll('**', ''))}</b>`);
    } else {
      out.push(inlineToHtml(line.replace(/^(\s*)[-*]\s+/, '$1• ')));
    }
  }
  return out.join('\n').trim();
}

async function sendMessage(token: string, chatId: string, text: string, html: boolean): Promise<Response> {
  return fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    body: JSON.stringify({
      chat_id: chatId,
      text,
      link_preview_options: { is_disabled: true },
      ...(html ? { parse_mode: 'HTML' } : {}),
    }),
  });
}

async function main(): Promise<void> {
  const chatId = process.env.DEV_NOTIFY_TG_CHAT_ID;
  if (!chatId || process.env.NODE_ENV === 'production') return;
  const text = await readText();
  if (!text) return;

  const token = await readBotToken();
  for (const chunk of splitIntoChunks(text)) {
    let response = await sendMessage(token, chatId, markdownToHtml(chunk), true);
    // Разметку Telegram не принял — важнее доставить текст, пусть и без оформления.
    if (response.status === 400) response = await sendMessage(token, chatId, chunk, false);
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { description?: string } | null;
      throw new Error(`Telegram responded ${response.status}: ${body?.description ?? 'no description'}`);
    }
  }
}

try {
  await main();
} catch (error) {
  // Текст только своих ошибок: сетевая может содержать адрес запроса, а в нём токен.
  const known = error instanceof Error && !(error instanceof TypeError) && !error.message.includes('api.telegram.org');
  console.error(`dev-tg-notify: ${known ? error.message : error instanceof Error ? error.name : 'unknown error'}`);
  process.exitCode = 1;
}
