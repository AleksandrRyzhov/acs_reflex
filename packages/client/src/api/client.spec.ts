import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { formatErrorMessage } from '@reflex/shared';
import { ApiError, api } from './client';
import { csrfStorage } from './csrf';

interface Call {
  method: string;
  url: string;
  csrf: string | null;
}

const realFetch = globalThis.fetch;

/**
 * Подмена fetch: сервер принимает изменение только с токеном `serverToken`,
 * `/auth/me` отвечает сессией `meUserId` (или `meStatus`, если задан).
 */
function fakeServer(state: { serverToken: string; meUserId: string; meStatus?: number }) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const csrf = (init?.headers as Record<string, string> | undefined)?.['x-csrf-token'] ?? null;
    calls.push({ method, url, csrf });

    if (url === '/api/auth/me') {
      if (state.meStatus) return errorResponse(state.meStatus, 'auth.sessionExpired');
      return Response.json({ id: state.meUserId, csrfToken: state.serverToken });
    }
    if (csrf !== state.serverToken) return errorResponse(403, 'auth.csrfTokenInvalid');
    return Response.json({ ok: true });
  }) as typeof fetch;
  return calls;
}

function errorResponse(status: number, code: 'auth.csrfTokenInvalid' | 'auth.sessionExpired' | 'auth.originNotAllowed') {
  return Response.json({ code, message: formatErrorMessage(code), timestamp: new Date().toISOString() }, { status });
}

async function rejection(run: () => Promise<unknown>): Promise<ApiError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected rejection');
}

beforeEach(() => csrfStorage.clear());
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('api — отказ по CSRF-токену', () => {
  test('токен устарел, сессия того же оператора — свежий токен из /auth/me и один повтор', async () => {
    csrfStorage.set('old', 'user-1');
    const calls = fakeServer({ serverToken: 'fresh', meUserId: 'user-1' });

    expect(await api.post<unknown>('/positions', { name: 'x' })).toEqual({ ok: true });
    expect(calls.map((call) => `${call.method} ${call.url} ${call.csrf}`)).toEqual([
      'POST /api/positions old',
      'GET /api/auth/me null',
      'POST /api/positions fresh',
    ]);
    expect(csrfStorage.get()).toBe('fresh');
  });

  test('токена в памяти нет (вкладка перезагружена) — тоже восстанавливается', async () => {
    const calls = fakeServer({ serverToken: 'fresh', meUserId: 'user-1' });

    expect(await api.delete<unknown>('/positions/1')).toEqual({ ok: true });
    expect(calls).toHaveLength(3);
  });

  test('несколько отказов разом — один запрос /auth/me', async () => {
    csrfStorage.set('old', 'user-1');
    const calls = fakeServer({ serverToken: 'fresh', meUserId: 'user-1' });

    await Promise.all([api.post('/a'), api.post('/b'), api.post('/c')]);
    expect(calls.filter((call) => call.url === '/api/auth/me')).toHaveLength(1);
  });

  test('в соседней вкладке вошёл другой пользователь — auth.sessionChanged, без повтора и без смены токена', async () => {
    csrfStorage.set('old', 'user-1');
    const calls = fakeServer({ serverToken: 'other', meUserId: 'user-2' });

    const error = await rejection(() => api.post('/positions'));
    expect(error.code).toBe('auth.sessionChanged');
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    expect(csrfStorage.get()).toBe('old');
  });

  test('сессия кончилась — отказ /auth/me (auth.sessionExpired), а не отказ по токену', async () => {
    csrfStorage.set('old', 'user-1');
    fakeServer({ serverToken: 'fresh', meUserId: 'user-1', meStatus: 401 });

    const error = await rejection(() => api.post('/positions'));
    expect(error.code).toBe('auth.sessionExpired');
  });

  test('повтор тоже отклонён — ошибка уходит вызывающему, второго повтора нет', async () => {
    csrfStorage.set('old', 'user-1');
    const calls = fakeServer({ serverToken: 'fresh', meUserId: 'user-1' });
    // /auth/me отдаёт не тот токен, что ждёт сервер.
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', url: String(input), csrf: null });
      if (String(input) === '/api/auth/me') return Response.json({ id: 'user-1', csrfToken: 'still-wrong' });
      return errorResponse(403, 'auth.csrfTokenInvalid');
    }) as typeof fetch;

    const error = await rejection(() => api.post('/positions'));
    expect(error.code).toBe('auth.csrfTokenInvalid');
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(2);
  });

  test('чужой Origin — без повтора: обновление страницы не поможет', async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return errorResponse(403, 'auth.originNotAllowed');
    }) as typeof fetch;

    const error = await rejection(() => api.post('/positions'));
    expect(error.code).toBe('auth.originNotAllowed');
    expect(calls).toEqual(['/api/positions']);
  });
});
