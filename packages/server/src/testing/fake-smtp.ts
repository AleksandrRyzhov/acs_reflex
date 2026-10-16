/**
 * Фейковый SMTP-сервер для тестов (шаг 169) — по образцу startFakeTelegram:
 * `Bun.listen` на порту 0, без TLS; тест поднимает свой и останавливает в
 * `afterAll`. Сервер направляется на него настройками почты: `host: '127.0.0.1'`,
 * `port: fake.port`, `security: 'none'`.
 *
 * - `EHLO`/`HELO`, `AUTH PLAIN` (в строке и через 334), `AUTH LOGIN`, `MAIL FROM`,
 *   `RCPT TO`, `DATA`, `RSET`, `NOOP`, `QUIT`; STARTTLS не объявляется;
 * - вход: `setCredentials(логин, пароль)` — чужая пара получает 535, как от
 *   почтового сервера; без `setCredentials` принимается любая;
 * - принятые письма — в `messages`: конверт и сырое тело (разбор — `parseRawMail`);
 * - `failNext('RCPT', 550)` — следующая такая команда получает этот код;
 *   `failNext('DATA', 451)` — отказ после тела письма; `'drop'` вместо кода —
 *   соединение рвётся без ответа.
 */

export type FakeSmtpCommand = 'EHLO' | 'AUTH' | 'MAIL' | 'RCPT' | 'DATA';

export interface FakeSmtpMessage {
  readonly from: string;
  readonly to: readonly string[];
  /** Логин, под которым вошёл клиент; `null` — без входа. */
  readonly user: string | null;
  /** Тело как пришло после DATA, без завершающей точки и с убранным dot-stuffing. */
  readonly raw: string;
}

const REPLY_TEXT: Record<number, string> = {
  421: '4.7.0 Service not available, closing channel',
  450: '4.2.1 Mailbox unavailable, try later',
  451: '4.3.0 Local error in processing',
  452: '4.3.1 Insufficient system storage',
  530: '5.7.0 Authentication required',
  534: '5.7.9 Please log in with your web browser',
  535: '5.7.8 Authentication failed: invalid user or password',
  550: '5.1.1 User unknown',
  551: '5.1.6 User not local',
  552: '5.3.4 Message size exceeds fixed limit',
  553: '5.1.3 Mailbox name not allowed',
  554: '5.7.1 Message rejected as spam',
};

interface Session {
  buffer: string;
  mode: 'command' | 'data' | 'authPlain' | 'authLoginUser' | 'authLoginPassword';
  user: string | null;
  pendingLogin: string | null;
  from: string | null;
  to: string[];
  data: string[];
}

type Socket = import('bun').Socket<Session>;

export class FakeSmtp {
  readonly messages: FakeSmtpMessage[] = [];
  /** Все команды по порядку (без аргументов AUTH): «звал ли сервер почту вообще». */
  readonly commands: string[] = [];
  private credentials: { user: string; password: string } | null = null;
  private readonly faults: { command: FakeSmtpCommand; code: number | 'drop' }[] = [];

  constructor(private readonly server: import('bun').TCPSocketListener<Session>) {}

  get port(): number {
    return this.server.port;
  }

  setCredentials(user: string, password: string): void {
    this.credentials = { user, password };
  }

  /** Следующая команда `command` получит `code` (или обрыв соединения). */
  failNext(command: FakeSmtpCommand, code: number | 'drop'): void {
    this.faults.push({ command, code });
  }

  stop(): Promise<void> {
    this.server.stop(true);
    return Promise.resolve();
  }

  /** @internal */
  handle(socket: Socket, chunk: string): void {
    const session = socket.data;
    session.buffer += chunk;
    let index: number;
    while ((index = session.buffer.indexOf('\r\n')) >= 0) {
      const line = session.buffer.slice(0, index);
      session.buffer = session.buffer.slice(index + 2);
      if (!this.line(socket, session, line)) return;
    }
  }

  /** `false` — соединение закрыто, дальше не читать. */
  private line(socket: Socket, session: Session, line: string): boolean {
    if (session.mode === 'data') {
      if (line !== '.') {
        session.data.push(line.startsWith('..') ? line.slice(1) : line);
        return true;
      }
      session.mode = 'command';
      const fault = this.takeFault('DATA');
      if (fault !== null) return this.fail(socket, fault);
      this.messages.push({
        from: session.from ?? '',
        to: [...session.to],
        user: session.user,
        raw: session.data.join('\r\n'),
      });
      session.from = null;
      session.to = [];
      session.data = [];
      return reply(socket, 250, '2.0.0 Ok: queued');
    }
    if (session.mode === 'authPlain') {
      session.mode = 'command';
      return this.authPlain(socket, session, line);
    }
    if (session.mode === 'authLoginUser') {
      session.pendingLogin = decodeBase64(line);
      session.mode = 'authLoginPassword';
      return reply(socket, 334, 'UGFzc3dvcmQ6');
    }
    if (session.mode === 'authLoginPassword') {
      session.mode = 'command';
      return this.authResult(socket, session, session.pendingLogin ?? '', decodeBase64(line));
    }

    const [verb = '', ...rest] = line.split(' ');
    const command = verb.toUpperCase();
    const argument = rest.join(' ');
    this.commands.push(command);
    switch (command) {
      case 'EHLO':
      case 'HELO': {
        const fault = this.takeFault('EHLO');
        if (fault !== null) return this.fail(socket, fault);
        if (command === 'HELO') return reply(socket, 250, 'fake-smtp');
        socket.write('250-fake-smtp\r\n250-AUTH PLAIN LOGIN\r\n250-8BITMIME\r\n250 SIZE 10485760\r\n');
        return true;
      }
      case 'AUTH': {
        const fault = this.takeFault('AUTH');
        if (fault !== null) return this.fail(socket, fault);
        const [mechanism = '', initial] = argument.split(' ');
        if (mechanism.toUpperCase() === 'PLAIN') {
          if (initial) return this.authPlain(socket, session, initial);
          session.mode = 'authPlain';
          return reply(socket, 334, '');
        }
        if (mechanism.toUpperCase() === 'LOGIN') {
          if (initial) {
            session.pendingLogin = decodeBase64(initial);
            session.mode = 'authLoginPassword';
            return reply(socket, 334, 'UGFzc3dvcmQ6');
          }
          session.mode = 'authLoginUser';
          return reply(socket, 334, 'VXNlcm5hbWU6');
        }
        return reply(socket, 504, '5.5.4 Unrecognized authentication type');
      }
      case 'MAIL': {
        const fault = this.takeFault('MAIL');
        if (fault !== null) return this.fail(socket, fault);
        if (this.credentials && session.user === null) return reply(socket, 530, REPLY_TEXT[530]!);
        session.from = angleAddress(argument);
        session.to = [];
        return reply(socket, 250, '2.1.0 Ok');
      }
      case 'RCPT': {
        const fault = this.takeFault('RCPT');
        if (fault !== null) return this.fail(socket, fault);
        session.to.push(angleAddress(argument));
        return reply(socket, 250, '2.1.5 Ok');
      }
      case 'DATA':
        if (session.to.length === 0) return reply(socket, 503, '5.5.1 Error: need RCPT command');
        session.mode = 'data';
        session.data = [];
        return reply(socket, 354, 'End data with <CR><LF>.<CR><LF>');
      case 'RSET':
        session.from = null;
        session.to = [];
        session.data = [];
        return reply(socket, 250, '2.0.0 Ok');
      case 'NOOP':
        return reply(socket, 250, '2.0.0 Ok');
      case 'QUIT':
        reply(socket, 221, '2.0.0 Bye');
        socket.end();
        return false;
      default:
        return reply(socket, 502, '5.5.2 Error: command not recognized');
    }
  }

  private authPlain(socket: Socket, session: Session, encoded: string): boolean {
    // authzid \0 authcid \0 password
    const [, user = '', password = ''] = decodeBase64(encoded).split('\0');
    return this.authResult(socket, session, user, password);
  }

  private authResult(socket: Socket, session: Session, user: string, password: string): boolean {
    if (this.credentials && (this.credentials.user !== user || this.credentials.password !== password)) {
      return reply(socket, 535, REPLY_TEXT[535]!);
    }
    session.user = user;
    return reply(socket, 235, '2.7.0 Authentication successful');
  }

  private takeFault(command: FakeSmtpCommand): number | 'drop' | null {
    const index = this.faults.findIndex((fault) => fault.command === command);
    if (index < 0) return null;
    return this.faults.splice(index, 1)[0]!.code;
  }

  private fail(socket: Socket, code: number | 'drop'): boolean {
    if (code === 'drop') {
      socket.terminate();
      return false;
    }
    reply(socket, code, REPLY_TEXT[code] ?? `${Math.floor(code / 100)}.0.0 Error`);
    if (code === 421) {
      socket.end();
      return false;
    }
    return true;
  }
}

function reply(socket: Socket, code: number, text: string): true {
  socket.write(`${code} ${text}\r\n`);
  return true;
}

function decodeBase64(value: string): string {
  return Buffer.from(value.trim(), 'base64').toString('utf8');
}

/** `FROM:<a@b.ru> SIZE=123` → `a@b.ru`. */
function angleAddress(argument: string): string {
  return /<([^>]*)>/.exec(argument)?.[1] ?? argument.replace(/^(FROM|TO):/i, '').trim();
}

export async function startFakeSmtp(): Promise<FakeSmtp> {
  let fake: FakeSmtp | null = null;
  const server = Bun.listen<Session>({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      open(socket) {
        socket.data = { buffer: '', mode: 'command', user: null, pendingLogin: null, from: null, to: [], data: [] };
        socket.write('220 fake-smtp ESMTP\r\n');
      },
      data(socket, chunk) {
        fake?.handle(socket, chunk.toString('utf8'));
      },
      error() {
        // Клиент оборвал соединение — для фейка не ошибка.
      },
    },
  });
  fake = new FakeSmtp(server);
  return Promise.resolve(fake);
}

// --- Разбор письма ---

export interface ParsedMailAttachment {
  readonly filename: string | null;
  readonly contentType: string;
  readonly size: number;
  readonly cid: string | null;
}

export interface ParsedMail {
  /** Заголовки верхнего уровня, имена в нижнем регистре, значения развёрнуты (без переносов). */
  readonly headers: ReadonlyMap<string, string>;
  /** Тема, раскодированная из RFC 2047. */
  readonly subject: string;
  readonly text: string | null;
  readonly html: string | null;
  readonly attachments: readonly ParsedMailAttachment[];
}

interface MimePart {
  headers: Map<string, string>;
  body: string;
}

/** Разбор сырого письма из `fake.messages`: тема, части text/plain и text/html, вложения. */
export function parseRawMail(raw: string): ParsedMail {
  const root = splitPart(raw);
  const leaves: MimePart[] = [];
  collectLeaves(root, leaves);
  let text: string | null = null;
  let html: string | null = null;
  const attachments: ParsedMailAttachment[] = [];
  for (const part of leaves) {
    const contentType = headerValue(part.headers.get('content-type') ?? 'text/plain');
    const disposition = part.headers.get('content-disposition') ?? '';
    const filename = parameter(disposition, 'filename') ?? parameter(part.headers.get('content-type') ?? '', 'name');
    const bytes = decodeBody(part.body, part.headers.get('content-transfer-encoding') ?? '7bit');
    const isAttachment = /^(attachment|inline)/i.test(disposition) || filename !== null;
    if (!isAttachment && contentType === 'text/plain' && text === null) text = bytes.toString('utf8');
    else if (!isAttachment && contentType === 'text/html' && html === null) html = bytes.toString('utf8');
    else {
      const cid = part.headers.get('content-id')?.replace(/^<|>$/g, '') ?? null;
      attachments.push({ filename, contentType, size: bytes.length, cid });
    }
  }
  return { headers: root.headers, subject: decodeWords(root.headers.get('subject') ?? ''), text, html, attachments };
}

function splitPart(raw: string): MimePart {
  const separator = raw.indexOf('\r\n\r\n');
  const head = separator < 0 ? raw : raw.slice(0, separator);
  const body = separator < 0 ? '' : raw.slice(separator + 4);
  const headers = new Map<string, string>();
  let last: string | null = null;
  for (const line of head.split('\r\n')) {
    if (/^\s/.test(line) && last !== null) {
      headers.set(last, `${headers.get(last)} ${line.trim()}`);
      continue;
    }
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    last = line.slice(0, colon).trim().toLowerCase();
    headers.set(last, line.slice(colon + 1).trim());
  }
  return { headers, body };
}

function collectLeaves(part: MimePart, into: MimePart[]): void {
  const contentType = part.headers.get('content-type') ?? '';
  const boundary = parameter(contentType, 'boundary');
  if (!/^multipart\//i.test(contentType) || boundary === null) {
    into.push(part);
    return;
  }
  const chunks = part.body.split(`--${boundary}`);
  // Первый кусок — преамбула, последний начинается с «--» (конец).
  for (const chunk of chunks.slice(1)) {
    if (chunk.startsWith('--')) break;
    collectLeaves(splitPart(chunk.replace(/^\r\n/, '').replace(/\r\n$/, '')), into);
  }
}

function headerValue(value: string): string {
  return value.split(';')[0]!.trim().toLowerCase();
}

/** Параметр заголовка: `name="a.pdf"` или RFC 2231 `name*=utf-8''%D0%B0.pdf` (в т. ч. по частям `name*0*=`). */
function parameter(header: string, name: string): string | null {
  const plain = new RegExp(`(?:^|;)\\s*${name}="?([^";]*)"?`, 'i').exec(header);
  if (plain) return decodeWords(plain[1]!);
  const pieces = [...header.matchAll(new RegExp(`${name}\\*(\\d*)\\*?="?([^";]*)"?`, 'gi'))];
  if (pieces.length === 0) return null;
  const joined = pieces
    .sort((a, b) => Number(a[1] || 0) - Number(b[1] || 0))
    .map((piece) => piece[2]!)
    .join('');
  return decodeURIComponent(joined.replace(/^[^']*'[^']*'/, ''));
}

function decodeBody(body: string, encoding: string): Buffer {
  switch (encoding.trim().toLowerCase()) {
    case 'base64':
      return Buffer.from(body.replace(/\s+/g, ''), 'base64');
    case 'quoted-printable':
      return decodeQuotedPrintable(body.replace(/=\r\n/g, ''));
    default:
      return Buffer.from(body, 'utf8');
  }
}

function decodeQuotedPrintable(value: string): Buffer {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const char = value[i]!;
    const hex = value.slice(i + 1, i + 3);
    if (char === '=' && /^[0-9A-F]{2}$/i.test(hex)) {
      bytes.push(Number.parseInt(hex, 16));
      i += 2;
    } else {
      bytes.push(...Buffer.from(char, 'utf8'));
    }
  }
  return Buffer.from(bytes);
}

/** RFC 2047: `=?UTF-8?B?…?=` и `=?UTF-8?Q?…?=`; пробелы между словами-кодами убираются. */
function decodeWords(value: string): string {
  return value
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_match, _charset: string, kind: string, text: string) =>
      kind.toUpperCase() === 'B'
        ? Buffer.from(text, 'base64').toString('utf8')
        : decodeQuotedPrintable(text.replace(/_/g, ' ')).toString('utf8'),
    );
}
