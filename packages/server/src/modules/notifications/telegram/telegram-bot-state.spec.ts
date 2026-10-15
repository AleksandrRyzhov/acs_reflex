import { describe, expect, it } from 'bun:test';
import { TelegramApiError } from './telegram-api-error';
import { TELEGRAM_UNREACHABLE_AFTER_MS, TelegramBotState } from './telegram-bot-state';

const T0 = new Date('2026-10-14T10:00:00Z');
const failure = (kind: 'api' | 'network' | 'timeout', code: number | null = null) => ({
  ok: false as const,
  error: new TelegramApiError('getMe', kind, code),
});

function enabledState(): TelegramBotState {
  const state = new TelegramBotState();
  state.setConfig({ configured: true, enabled: true, keyMismatch: false });
  return state;
}

describe('TelegramBotState', () => {
  it('нет токена — off; выключен — off; чужой ключ — keyMismatch', () => {
    const state = new TelegramBotState();
    expect(state.status()).toBe('off');
    state.setConfig({ configured: true, enabled: false, keyMismatch: false });
    expect(state.status()).toBe('off');
    state.setConfig({ configured: true, enabled: false, keyMismatch: true });
    expect(state.status()).toBe('keyMismatch');
    expect(state.keyMismatch).toBe(true);
  });

  it('ошибка API — error с кодом; успех снимает ошибку', () => {
    const state = enabledState();
    expect(state.status()).toBe('ok');
    state.record(failure('api', 401), T0);
    expect(state.status()).toBe('error');
    expect(state.calls().lastErrorCode).toBe(401);
    state.record(failure('timeout'), T0);
    expect(state.calls().lastErrorCode).toBe('timeout');
    state.record({ ok: true }, T0);
    expect(state.status()).toBe('ok');
    expect(state.calls()).toEqual({ lastOkAt: T0, lastErrorCode: null });
  });

  it('telegram.unreachable — только после 15 минут неудач подряд у включённого бота', () => {
    const state = enabledState();
    state.record(failure('network'), T0);
    const later = (ms: number) => new Date(T0.getTime() + ms);
    expect(state.unreachable(later(TELEGRAM_UNREACHABLE_AFTER_MS - 1))).toBe(false);
    // Следующие неудачи не сдвигают начало отсчёта.
    state.record(failure('network'), later(60_000));
    expect(state.unreachable(later(TELEGRAM_UNREACHABLE_AFTER_MS))).toBe(true);

    state.setConfig({ configured: true, enabled: false, keyMismatch: false });
    expect(state.unreachable(later(TELEGRAM_UNREACHABLE_AFTER_MS))).toBe(false);
    state.setConfig({ configured: true, enabled: true, keyMismatch: false });
    state.record({ ok: true }, later(TELEGRAM_UNREACHABLE_AFTER_MS));
    expect(state.unreachable(later(2 * TELEGRAM_UNREACHABLE_AFTER_MS))).toBe(false);
  });
});
