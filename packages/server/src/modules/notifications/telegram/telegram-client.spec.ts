import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { Logger } from '@nestjs/common';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../../testing/fake-telegram';
import { tgHtml } from './html';
import { TelegramApiError } from './telegram-api-error';
import { TelegramClient, type TelegramCallOutcome } from './telegram-client';

const TOKEN = fakeBotToken(700100200, 'q');

/** Ошибка целиком — сообщение, стек, поля, — как её увидел бы лог или ответ. */
function dump(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const fields = Object.fromEntries(Object.getOwnPropertyNames(error).map((name) => [name, String((error as never)[name])]));
  return `${error.message}\n${error.stack ?? ''}\n${JSON.stringify(fields)}\n${String(error.cause ?? '')}`;
}

async function caught(run: () => Promise<unknown>): Promise<TelegramApiError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof TelegramApiError) return error;
    throw error;
  }
  throw new Error('call did not fail');
}

describe('TelegramClient', () => {
  let fake: FakeTelegram;
  const outcomes: TelegramCallOutcome[] = [];
  const logged: string[] = [];
  const spies: { mockRestore(): void }[] = [];

  beforeAll(async () => {
    fake = await startFakeTelegram();
    fake.registerBot(TOKEN, { username: 'reflex_object_bot' });
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      spies.push(
        spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
          logged.push(args.map(String).join(' '));
        }),
      );
    }
  });

  afterAll(async () => {
    for (const spy of spies) spy.mockRestore();
    await fake.stop();
  });

  afterEach(() => {
    outcomes.length = 0;
    logged.length = 0;
  });

  function client(token = TOKEN, baseUrl = fake.baseUrl): TelegramClient {
    return new TelegramClient({ token, proxyUrl: null }, { baseUrl, onOutcome: (outcome) => outcomes.push(outcome) });
  }

  it('успех getMe', async () => {
    const me = await client().getMe();
    expect(me).toEqual({ id: 700100200, username: 'reflex_object_bot', firstName: 'Рефлекс' });
    expect(outcomes).toEqual([{ ok: true }]);
  });

  it('401 — api, код 401', async () => {
    const error = await caught(() => client(fakeBotToken(700100201, 'w')).getMe());
    expect(error.kind).toBe('api');
    expect(error.code).toBe(401);
    expect(error.description).toBe('Unauthorized');
    expect(outcomes).toEqual([{ ok: false, error }]);
  });

  it('429 с retry_after', async () => {
    fake.failNext({ code: 429, retryAfter: 2 });
    const error = await caught(() => client().sendMessage(42n, tgHtml`текст`));
    expect(error.kind).toBe('api');
    expect(error.code).toBe(429);
    expect(error.retryAfterSeconds).toBe(2);
  });

  it('migrate_to_chat_id — новый id чата в ошибке', async () => {
    fake.failNext({ code: 400, migrateToChatId: -1001234567890 });
    const error = await caught(() => client().sendMessage(-42n, tgHtml`текст`));
    expect(error.migrateToChatId).toBe(-1001234567890n);
  });

  it('обрыв — network', async () => {
    fake.failNext('drop');
    const error = await caught(() => client().getMe());
    expect(error.kind).toBe('network');
    expect(error.code).toBeNull();
  });

  it('отправка: текст, фото и документ доходят до Telegram', async () => {
    fake.sent.length = 0;
    await client().sendMessage(42n, tgHtml`<b>${'Иванов'}</b> пришёл`, { disablePreview: true });
    await client().sendPhoto(42n, new Uint8Array([0xff, 0xd8, 0xff]), tgHtml`кадр`);
    await client().sendDocument(42n, { name: 'report.pdf', bytes: new Uint8Array([1, 2, 3, 4]), mime: 'application/pdf' }, tgHtml`отчёт`);
    expect(fake.sent.map(({ method, chatId, text, parseMode, file }) => ({ method, chatId, text, parseMode, file }))).toEqual([
      { method: 'sendMessage', chatId: '42', text: '<b>Иванов</b> пришёл', parseMode: 'HTML', file: null },
      { method: 'sendPhoto', chatId: '42', text: 'кадр', parseMode: 'HTML', file: { name: 'photo.jpg', mime: 'image/jpeg', size: 3 } },
      { method: 'sendDocument', chatId: '42', text: 'отчёт', parseMode: 'HTML', file: { name: 'report.pdf', mime: 'application/pdf', size: 4 } },
    ]);
  });

  it('кнопка под сообщением, ответ на нажатие и снятие кнопки (шаг 218)', async () => {
    fake.sent.length = 0;
    await client().sendMessage(42n, tgHtml`сводка`, { button: { text: 'Показать', callback_data: 'missed:x' } });
    expect(fake.sent[0]!.button).toEqual({ text: 'Показать', data: 'missed:x' });
    await client().answerCallbackQuery('q-1', 'Отправляю');
    await client().removeInlineKeyboard(42n, 7);
    expect(fake.answers.at(-1)).toEqual({ callbackQueryId: 'q-1', text: 'Отправляю' });
    expect(fake.edits.at(-1)).toEqual({ chatId: '42', messageId: 7, buttons: 0 });
  });

  it('токен не в ошибке и не в логе', async () => {
    // Порт, на котором никто не слушает: ошибка fetch Bun несёт URL — с токеном в пути.
    const closed = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() });
    const deadBase = `http://127.0.0.1:${closed.port}`;
    await closed.stop(true);

    const refused = await caught(() => client(TOKEN, deadBase).getMe());
    expect(refused.kind).toBe('network');
    fake.failNext('drop');
    const dropped = await caught(() => client().sendMessage(42n, tgHtml`Секретов пришёл`));
    fake.failNext({ code: 403 });
    const blocked = await caught(() => client().sendMessage(42n, tgHtml`Секретов пришёл`));
    const rejected = await caught(() => client(fakeBotToken(700100202, 'e')).getMe());

    const secret = TOKEN.split(':')[1]!;
    for (const error of [refused, dropped, blocked, rejected]) {
      expect(dump(error)).not.toContain(secret);
      expect(dump(error)).not.toContain('/bot');
      expect(error.cause).toBeUndefined();
    }
    expect(logged.length).toBeGreaterThan(0);
    const output = logged.join('\n');
    expect(output).not.toContain(secret);
    expect(output).not.toContain(fakeBotToken(700100202, 'e').split(':')[1]!);
    expect(output).not.toContain('/bot');
    // Текст сообщения тоже не логируется (там ФИО).
    expect(output).not.toContain('Секретов');
  });
});
