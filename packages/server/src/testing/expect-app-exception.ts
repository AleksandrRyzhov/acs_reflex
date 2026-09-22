import { expect } from 'bun:test';
import { isAppException, type ErrorCode } from '@reflex/shared';

/** Проверяет, что промис отклоняется AppException с заданным кодом. */
export async function expectAppException(promise: Promise<unknown>, code: ErrorCode): Promise<void> {
  try {
    await promise;
    throw new Error(`ожидалось исключение с кодом ${code}`);
  } catch (error) {
    expect(isAppException(error)).toBe(true);
    if (isAppException(error)) expect(error.code).toBe(code);
  }
}
