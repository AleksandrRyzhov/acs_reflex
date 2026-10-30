import { describe, expect, test } from 'bun:test';
import { TALK_CHUNK_BYTES, TALK_MAX_FAILURES, TALK_MAX_IN_FLIGHT, TalkUploader } from './talk-uploader';

interface Call {
  seq: number;
  bytes: number;
  resolve: () => void;
  reject: (error: unknown) => void;
}

function setup(isEnded: (error: unknown) => boolean = () => false) {
  const calls: Call[] = [];
  const failures: unknown[] = [];
  const uploader = new TalkUploader(
    (seq, chunk) =>
      new Promise<void>((resolve, reject) => {
        calls.push({ seq, bytes: chunk.length, resolve, reject });
      }),
    isEnded,
    (error) => failures.push(error),
  );
  /** `ms` голоса кадрами по 20 мс. */
  const speak = (ms: number) => {
    for (let i = 0; i < ms / 20; i++) uploader.push(new Uint8Array(160));
  };
  return { uploader, calls, failures, speak };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('TalkUploader — голос пачками по 100 мс', () => {
  test('пять кадров по 20 мс — одна пачка 800 байт, номера по порядку', () => {
    const { calls, speak } = setup();
    speak(80);
    expect(calls).toHaveLength(0);
    speak(120);
    expect(calls.map((call) => [call.seq, call.bytes])).toEqual([
      [0, TALK_CHUNK_BYTES],
      [1, TALK_CHUNK_BYTES],
    ]);
  });

  test('в полёте не больше двух запросов; ответ — уходит следующая', async () => {
    const { calls, speak } = setup();
    speak(300);
    expect(calls).toHaveLength(TALK_MAX_IN_FLIGHT);
    calls[0]!.resolve();
    await tick();
    expect(calls.map((call) => call.seq)).toEqual([0, 1, 2]);
  });

  test('отстали больше чем на 500 мс — старые пачки выброшены, номера — с пропуском', async () => {
    const { calls, speak } = setup();
    speak(1_000);
    calls[0]!.resolve();
    calls[1]!.resolve();
    await tick();
    // 0 и 1 ушли, из восьми ждавших (2…9) осталось пять последних (5…9).
    expect(calls.slice(2).map((call) => call.seq)).toEqual([5, 6]);
  });

  test('разговор закончился на сервере — onFailed и больше ничего не уходит', async () => {
    const ended = new Error('talkNotFound');
    const { calls, failures, speak } = setup((error) => error === ended);
    speak(300);
    calls[0]!.reject(ended);
    await tick();
    expect(failures).toEqual([ended]);
    calls[1]!.resolve();
    speak(500);
    await tick();
    expect(calls).toHaveLength(2);
  });

  test('сеть сбоит — до 20 неудач подряд терпим, успех сбрасывает счёт', async () => {
    const { calls, failures, speak } = setup();
    for (let i = 0; i < TALK_MAX_FAILURES - 1; i++) {
      speak(100);
      calls.at(-1)!.reject(new Error('network'));
      await tick();
    }
    expect(failures).toHaveLength(0);
    speak(100);
    calls.at(-1)!.resolve();
    await tick();
    for (let i = 0; i < TALK_MAX_FAILURES; i++) {
      speak(100);
      calls.at(-1)!.reject(new Error('network'));
      await tick();
    }
    expect(failures).toHaveLength(1);
  });

  test('stop — недоотправленное выброшено, новые кадры не уходят', () => {
    const { uploader, calls, speak } = setup();
    speak(400);
    uploader.stop();
    speak(400);
    expect(calls).toHaveLength(TALK_MAX_IN_FLIGHT);
  });
});
