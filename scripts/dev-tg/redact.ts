/**
 * Очистка текста перед записью в outbox (ADR-0047, п. 2).
 * Не смогли прочитать файл окружения — очистка не выполнена: сообщение не пишется.
 */
import { readFileSync, statSync } from 'node:fs';

/** Короче этого значения секрет не подставляется: «a» или «admin» выели бы обычный текст. */
const SECRET_MIN_LENGTH = 8;

const SECRET_NAME = /(^|_)(KEY|SECRET|TOKEN|PASSWORD|PASSWD|PWD)$/i;
const PEM_BLOCK = /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g;
/** Токен бота Telegram: `<id>:<35 символов>`. */
const BOT_TOKEN = /\d{5,}:[A-Za-z0-9_-]{35}/g;

const HIDDEN = '[скрыто]';

export class RedactError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RedactError';
  }
}

export function isSecretName(name: string): boolean {
  return SECRET_NAME.test(name) || name === 'DATABASE_URL';
}

/** Читает файл. Каталог, обрыв чтения, отказ в доступе — одна и та же ошибка, без пути и содержимого. */
function readEnvFile(envFile: string): string {
  try {
    const info = statSync(envFile);
    if (info.isDirectory()) throw new RedactError('env file is not readable');
    return readFileSync(envFile, 'utf8');
  } catch (error) {
    if (error instanceof RedactError) throw error;
    const code = (error as { code?: string }).code;
    if (code === 'ENOENT') return '';
    throw new RedactError('env file is not readable');
  }
}

function parseEnv(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    values.set(key, value);
  }
  return values;
}

function databasePassword(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const password = new URL(url).password;
    return password ? decodeURIComponent(password) : null;
  } catch {
    return null;
  }
}

function collectSecrets(envText: string): string[] {
  const fromFile = parseEnv(envText);
  const found = new Map<string, string>();
  const add = (name: string, value: string | undefined): void => {
    if (!isSecretName(name) || value === undefined) return;
    if (value.length < SECRET_MIN_LENGTH || value === HIDDEN) return;
    found.set(value, name);
  };
  for (const [name, value] of fromFile) add(name, value);
  for (const [name, value] of Object.entries(process.env)) add(name, value);
  const password = databasePassword(fromFile.get('DATABASE_URL') ?? process.env.DATABASE_URL);
  if (password && password.length >= SECRET_MIN_LENGTH) found.set(password, 'DATABASE_URL');
  return [...found.keys()].sort((a, b) => b.length - a.length);
}

function replaceLiteral(text: string, needle: string): string {
  return text.split(needle).join(HIDDEN);
}

export function redactText(text: string, envFile: string): string {
  let raw: string;
  try {
    raw = readEnvFile(envFile);
  } catch (error) {
    if (error instanceof RedactError) throw error;
    throw new RedactError('env file is not readable');
  }
  try {
    let clean = text;
    for (const secret of collectSecrets(raw)) clean = replaceLiteral(clean, secret);
    clean = clean.replace(PEM_BLOCK, HIDDEN);
    clean = clean.replace(BOT_TOKEN, HIDDEN);
    return clean;
  } catch (error) {
    if (error instanceof RedactError) throw error;
    throw new RedactError('redact failed');
  }
}
