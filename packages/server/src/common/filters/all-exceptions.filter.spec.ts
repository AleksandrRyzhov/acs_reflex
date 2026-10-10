import 'reflect-metadata';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Body, Controller, Get, type INestApplication, Post } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AppException, type ErrorResponse, isErrorResponse, setupZodLocale } from '@reflex/shared';
import { z } from 'zod';
import { Prisma } from '../../../generated/prisma/client';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';
import { AllExceptionsFilter } from './all-exceptions.filter';

setupZodLocale();

const bodySchema = z.object({ name: z.string().min(2, 'Минимум 2 символа') });

@Controller('probe')
class ProbeController {
  @Get('domain-error')
  domainError(): never {
    throw new AppException('license.notActivated');
  }

  @Get('with-params')
  withParams(): never {
    throw new AppException('auth.tooManyAttempts', { seconds: 30 });
  }

  @Get('unexpected')
  unexpected(): never {
    // Имитация непредвиденной ошибки с чувствительными подробностями.
    throw new Error('connection refused at 10.0.0.5, password=secret123');
  }

  @Get('no-partition')
  noPartition(): never {
    // Форма ошибки Prisma 7 + adapter-pg на вставку в events без партиции (установлено пробой на реальной БД).
    throw new Prisma.PrismaClientKnownRequestError('', {
      code: 'P2039',
      clientVersion: '7.10.0',
      meta: {
        modelName: 'Event',
        driverAdapterError: {
          name: 'DriverAdapterError',
          cause: { originalCode: '23514', originalMessage: 'no partition of relation "events" found for row', kind: 'postgres' },
        },
      },
    });
  }

  @Post('validate')
  validate(@Body(new ZodValidationPipe(bodySchema)) body: z.infer<typeof bodySchema>): unknown {
    return body;
  }
}

describe('AllExceptionsFilter (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ProbeController],
      providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    await app.listen(0);
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('отдаёт доменную ошибку в контрактном формате', async () => {
    const response = await fetch(`${baseUrl}/probe/domain-error`);
    const body = (await response.json()) as ErrorResponse;

    expect(response.status).toBe(403);
    expect(isErrorResponse(body)).toBe(true);
    expect(body.code).toBe('license.notActivated');
    expect(body.message).toBe('Система не активирована');
    expect(body.path).toBe('/probe/domain-error');
    expect(Date.parse(body.timestamp)).not.toBeNaN();
  });

  it('подставляет параметры в сообщение и возвращает их отдельно', async () => {
    const response = await fetch(`${baseUrl}/probe/with-params`);
    const body = (await response.json()) as ErrorResponse;

    expect(response.status).toBe(429);
    expect(body.message).toBe('Слишком много попыток входа. Повторите через 30 с');
    // params нужны клиенту машиночитаемо — например, для таймера обратного отсчёта.
    expect(body.params).toEqual({ seconds: 30 });
  });

  it('скрывает подробности непредвиденной ошибки', async () => {
    const response = await fetch(`${baseUrl}/probe/unexpected`);
    const text = await response.text();

    expect(response.status).toBe(500);
    // Ни адреса, ни пароля, ни стека в ответе быть не должно.
    expect(text).not.toContain('10.0.0.5');
    expect(text).not.toContain('secret123');
    expect(text).not.toContain('at Object');

    const body = JSON.parse(text) as ErrorResponse;
    expect(body.code).toBe('common.internal');
    expect(body.message).toBe('Внутренняя ошибка сервера');
  });

  it('журнал без партиции на текущую дату — 503 с понятной причиной, а не «внутренняя ошибка»', async () => {
    const response = await fetch(`${baseUrl}/probe/no-partition`);
    const body = (await response.json()) as ErrorResponse;

    expect(response.status).toBe(503);
    expect(body.code).toBe('common.journalUnavailable');
    expect(body.message).toContain('часы сервера');
  });

  it('возвращает ошибки валидации по полям', async () => {
    const response = await fetch(`${baseUrl}/probe/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'x' }),
    });
    const body = (await response.json()) as ErrorResponse;

    expect(response.status).toBe(400);
    expect(body.code).toBe('common.validation');
    expect(body.fieldErrors).toEqual({ name: 'Минимум 2 символа' });
  });

  it('пропускает корректный запрос', async () => {
    const response = await fetch(`${baseUrl}/probe/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Иванов' }),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ name: 'Иванов' });
  });

  it('превращает неизвестный маршрут в контрактную ошибку', async () => {
    const response = await fetch(`${baseUrl}/probe/no-such-route`);
    const body = (await response.json()) as ErrorResponse;

    expect(response.status).toBe(404);
    // Даже встроенная ошибка NestJS приходит в нашем формате —
    // клиенту не нужно разбирать два разных вида ответов.
    expect(isErrorResponse(body)).toBe(true);
    expect(body.code).toBe('common.notFound');
  });

  it('сообщает о некорректном JSON понятным кодом', async () => {
    const response = await fetch(`${baseUrl}/probe/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{ это не json',
    });
    const body = (await response.json()) as ErrorResponse;

    expect(response.status).toBe(400);
    expect(body.code).toBe('common.malformedJson');
  });
});
