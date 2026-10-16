import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { ApiError } from '../api/client';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from './forms';

describe('zodFormValidator', () => {
  const schema = z.object({
    name: z.string().min(1, 'name-required').min(3, 'name-short'),
    contacts: z.array(z.object({ phone: z.string().regex(/^\d+$/, 'phone-digits') })),
  });
  const validate = zodFormValidator(schema);

  test('верные значения — ошибок нет', () => {
    expect(validate({ name: 'Иванов', contacts: [{ phone: '123' }] })).toEqual({});
  });

  test('на поле — первая ошибка схемы; путь вложенного поля — через точку, как в @mantine/form', () => {
    expect(validate({ name: '', contacts: [{ phone: '1' }, { phone: 'x' }] })).toEqual({
      name: 'name-required',
      'contacts.1.phone': 'phone-digits',
    });
  });
});

describe('applyServerFieldErrors', () => {
  const form = () => {
    const calls: Record<string, string>[] = [];
    return { calls, setErrors: (errors: Record<string, string>) => calls.push(errors) };
  };

  test('ошибка сервера с fieldErrors подсвечивает поля и считается обработанной', () => {
    const target = form();
    const error = new ApiError(
      { code: 'common.validation', message: 'm', timestamp: '2026-10-11T00:00:00Z', fieldErrors: { name: 'taken' } },
      400,
    );
    expect(applyServerFieldErrors(target, error)).toBe(true);
    expect(target.calls).toEqual([{ name: 'taken' }]);
  });

  test('ошибка без полей и не-API ошибка уходят в общую нотификацию', () => {
    const target = form();
    const error = new ApiError({ code: 'common.internal', message: 'm', timestamp: '2026-10-11T00:00:00Z' }, 500);
    expect(applyServerFieldErrors(target, error)).toBe(false);
    expect(applyServerFieldErrors(target, new Error('network'))).toBe(false);
    expect(target.calls).toEqual([]);
  });
});

describe('revealFormErrors', () => {
  test('без страницы (сервер, тесты) — ничего не делает и не падает', () => {
    revealFormErrors({ name: 'name-required' }, {});
  });
});
