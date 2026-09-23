import { describe, expect, it } from 'bun:test';
import { AppException, isAppException } from './app-exception';
import { ERROR_CATALOG, formatErrorMessage } from './codes';
import { isErrorResponse } from './response';

describe('каталог ошибок', () => {
  it('у каждого кода есть статус и непустой шаблон', () => {
    for (const [code, definition] of Object.entries(ERROR_CATALOG)) {
      expect(definition.status, `${code}: статус`).toBeGreaterThanOrEqual(400);
      expect(definition.status, `${code}: статус`).toBeLessThan(600);
      expect(definition.template.length, `${code}: шаблон`).toBeGreaterThan(0);
    }
  });

  it('коды следуют формату домен.чтоСлучилось', () => {
    // Домен может быть составным словом (accessGroup) — как и в каталоге
    // событий (events/catalog.spec.ts), первая буква домена строчная.
    for (const code of Object.keys(ERROR_CATALOG)) {
      expect(code, code).toMatch(/^[a-z][a-zA-Z]*\.[a-zA-Z]+$/);
    }
  });

  it('сообщения написаны по-русски', () => {
    // Тексты предназначены пользователю; английский здесь — ошибка.
    for (const [code, definition] of Object.entries(ERROR_CATALOG)) {
      expect(definition.template, `${code}`).toMatch(/[а-яА-ЯёЁ]/);
    }
  });
});

describe('formatErrorMessage', () => {
  it('подставляет параметры в шаблон', () => {
    expect(formatErrorMessage('auth.tooManyAttempts', { seconds: 60 })).toBe(
      'Слишком много попыток входа. Повторите через 60 с',
    );
  });

  it('возвращает шаблон как есть, когда параметров нет', () => {
    expect(formatErrorMessage('auth.invalidCredentials')).toBe('Неверный логин или пароль');
  });

  it('оставляет плейсхолдер, если параметр забыт', () => {
    // Видимый {seconds} в интерфейсе — сигнал о пропущенном параметре.
    // Это заметнее молчаливой подстановки пустой строки.
    expect(formatErrorMessage('auth.tooManyAttempts')).toContain('{seconds}');
  });

  it('подставляет несколько вхождений и игнорирует лишние параметры', () => {
    expect(formatErrorMessage('permission.notSubset', { permissions: 'users.create', extra: 'x' })).toBe(
      'Нельзя выдать права, которых нет у вас: users.create',
    );
  });
});

describe('AppException', () => {
  it('берёт статус и сообщение из каталога', () => {
    const error = new AppException('license.notActivated');

    expect(error.code).toBe('license.notActivated');
    expect(error.status).toBe(403);
    expect(error.message).toBe('Система не активирована');
    expect(error).toBeInstanceOf(Error);
    expect(isAppException(error)).toBe(true);
  });

  it('формирует ответ в контрактном формате', () => {
    const error = new AppException(
      'permission.notSubset',
      { permissions: 'users.delete' },
      { fieldErrors: { permissions: 'Недоступное право' } },
    );

    const response = error.toResponse('/api/users');

    expect(isErrorResponse(response)).toBe(true);
    expect(response.code).toBe('permission.notSubset');
    expect(response.message).toContain('users.delete');
    expect(response.params).toEqual({ permissions: 'users.delete' });
    expect(response.fieldErrors).toEqual({ permissions: 'Недоступное право' });
    expect(response.path).toBe('/api/users');
    expect(Date.parse(response.timestamp)).not.toBeNaN();
  });

  it('не включает в ответ пустые поля', () => {
    const response = new AppException('common.notFound').toResponse();

    expect(response).not.toHaveProperty('params');
    expect(response).not.toHaveProperty('fieldErrors');
    expect(response).not.toHaveProperty('confirmable');
    expect(response).not.toHaveProperty('path');
  });

  it('сохраняет исходную ошибку в cause, не показывая её клиенту', () => {
    const cause = new Error('connection refused at 10.0.0.5');
    const error = new AppException('common.internal', undefined, { cause });

    expect(error.cause).toBe(cause);
    // Внутренние подробности не должны утечь в ответ пользователю.
    expect(JSON.stringify(error.toResponse())).not.toContain('10.0.0.5');
  });
});

describe('isErrorResponse', () => {
  it('отличает ответ об ошибке от прочих значений', () => {
    expect(isErrorResponse({ code: 'common.internal', message: 'x' })).toBe(true);
    expect(isErrorResponse({ message: 'нет кода' })).toBe(false);
    expect(isErrorResponse(null)).toBe(false);
    expect(isErrorResponse('строка')).toBe(false);
  });
});
