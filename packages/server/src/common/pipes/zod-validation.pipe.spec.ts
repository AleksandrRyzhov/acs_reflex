import { describe, expect, it } from 'bun:test';
import { AppException, setupZodLocale } from '@reflex/shared';
import { z } from 'zod';
import { ZodValidationPipe } from './zod-validation.pipe';

setupZodLocale();

const metadata = { type: 'body' as const, metatype: undefined, data: undefined };

describe('ZodValidationPipe', () => {
  const schema = z.object({
    name: z.string().min(2, 'Минимум 2 символа'),
    age: z.number().int().optional(),
  });

  it('пропускает корректные данные', () => {
    const pipe = new ZodValidationPipe(schema);
    expect(pipe.transform({ name: 'Иванов', age: 30 }, metadata)).toEqual({
      name: 'Иванов',
      age: 30,
    });
  });

  it('применяет преобразования схемы, а не возвращает исходное значение', () => {
    const trimming = z.object({ name: z.string().trim() });
    const pipe = new ZodValidationPipe(trimming);

    expect(pipe.transform({ name: '  Иванов  ' }, metadata)).toEqual({ name: 'Иванов' });
  });

  it('подставляет значения по умолчанию', () => {
    const withDefault = z.object({ page: z.number().default(1) });
    const pipe = new ZodValidationPipe(withDefault);

    expect(pipe.transform({}, metadata)).toEqual({ page: 1 });
  });

  it('бросает AppException с кодом common.validation', () => {
    const pipe = new ZodValidationPipe(schema);

    try {
      pipe.transform({ name: 'x' }, metadata);
      throw new Error('должно было выбросить исключение');
    } catch (error) {
      expect(error).toBeInstanceOf(AppException);
      const appError = error as AppException;
      expect(appError.code).toBe('common.validation');
      expect(appError.status).toBe(400);
    }
  });

  it('складывает ошибки полей в fieldErrors', () => {
    const pipe = new ZodValidationPipe(schema);

    try {
      pipe.transform({ name: 'x' }, metadata);
      throw new Error('должно было выбросить исключение');
    } catch (error) {
      expect((error as AppException).fieldErrors).toEqual({ name: 'Минимум 2 символа' });
    }
  });

  it('сохраняет путь до вложенных полей и индексы массивов', () => {
    const nested = z.object({
      cards: z.array(z.object({ number: z.string().min(1, 'Укажите номер') })),
    });
    const pipe = new ZodValidationPipe(nested);

    try {
      pipe.transform({ cards: [{ number: 'ok' }, { number: '' }] }, metadata);
      throw new Error('должно было выбросить исключение');
    } catch (error) {
      // Точечный путь позволяет клиенту найти конкретное поле формы.
      expect((error as AppException).fieldErrors).toEqual({ 'cards.1.number': 'Укажите номер' });
    }
  });

  it('использует русские сообщения по умолчанию', () => {
    const pipe = new ZodValidationPipe(z.object({ age: z.number() }));

    try {
      pipe.transform({ age: 'не число' }, metadata);
      throw new Error('должно было выбросить исключение');
    } catch (error) {
      const message = (error as AppException).fieldErrors?.age ?? '';
      expect(message).toMatch(/[а-яА-ЯёЁ]/);
    }
  });

  it('оставляет по одному сообщению на поле', () => {
    const strict = z.object({ name: z.string().min(5, 'Слишком коротко').startsWith('А', 'Должно начинаться с А') });
    const pipe = new ZodValidationPipe(strict);

    try {
      pipe.transform({ name: 'бы' }, metadata);
      throw new Error('должно было выбросить исключение');
    } catch (error) {
      const fieldErrors = (error as AppException).fieldErrors ?? {};
      expect(Object.keys(fieldErrors)).toEqual(['name']);
    }
  });
});
