import { describe, expect, it } from 'bun:test';
import { addressAnswers } from './address-answers';

describe('addressAnswers — проверка конфликта перед сменой IP', () => {
  it('кто-то принимает соединения на адресе и порту — занято', async () => {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
    try {
      expect(await addressAnswers('127.0.0.1', server.port!, 1_000)).toBe(true);
    } finally {
      await server.stop(true);
    }
  });

  it('отказ в соединении — свободно', async () => {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
    const port = server.port!;
    await server.stop(true);
    expect(await addressAnswers('127.0.0.1', port, 1_000)).toBe(false);
  });
});
