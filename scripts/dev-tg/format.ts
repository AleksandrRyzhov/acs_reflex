/**
 * Разбиение и Markdown→HTML для Telegram. Перенесено из scripts/dev-tg-notify.ts
 * без изменения правил: хук больше не шлёт сам, этим занимается отправитель.
 */

/** Предел `sendMessage` — 4096 символов, и это уже HTML, не исходный Markdown. */
export const TELEGRAM_TEXT_LIMIT = 4096;

/** Первый рез: по строкам, с запасом. Дальше `splitForHtml` добивает до предела HTML. */
const MAX_CHUNK = 3800;

/** Режет по строкам; блок кода на границе закрывается и открывается заново, чтобы разметка не ломалась. */
export function splitIntoChunks(text: string, max = MAX_CHUNK): string[] {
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
    while (line.length > max) {
      flush();
      current += `${current ? '\n' : ''}${line.slice(0, max)}`;
      line = line.slice(max);
    }
    if (current.length + line.length + 1 > max) flush();
    current += `${current ? '\n' : ''}${line}`;
    if (line.trimStart().startsWith('```')) inFence = !inFence;
  }
  flush();
  return chunks;
}

/** Части, у каждой из которых HTML не длиннее предела Telegram. */
export function splitForHtml(text: string): string[] {
  const out: string[] = [];
  for (const chunk of splitIntoChunks(text)) fitHtml(chunk, out);
  return out;
}

function fitHtml(markdown: string, out: string[]): void {
  if (!markdown.trim()) return;
  if (markdownToHtml(markdown).length <= TELEGRAM_TEXT_LIMIT) {
    out.push(markdown);
    return;
  }
  if (markdown.length <= 1) {
    out.push(markdown);
    return;
  }
  const budget = Math.max(1, Math.floor(markdown.length / 2));
  const parts = splitIntoChunks(markdown, budget).filter((part) => part.trim());
  const stuck = parts.length <= 1 || parts.every((part) => part.length >= markdown.length);
  if (stuck) {
    const mid = Math.floor(markdown.length / 2);
    fitHtml(markdown.slice(0, mid), out);
    fitHtml(markdown.slice(mid), out);
    return;
  }
  for (const part of parts) fitHtml(part, out);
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

export function markdownToHtml(markdown: string): string {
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
  if (inFence) out.push(`<pre>${escapeHtml(code.join('\n'))}</pre>`);
  return out.join('\n').trim();
}
