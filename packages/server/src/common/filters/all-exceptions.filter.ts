import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { AppException, type ErrorResponse, isAppException } from '@reflex/shared';
import type { Request, Response } from 'express';
import { isMissingEventsPartition } from '../database/prisma-errors';

/**
 * Глобальный фильтр исключений — единственное место, где ошибка
 * превращается в HTTP-ответ.
 *
 * Гарантирует, что клиент всегда получает ответ в формате ErrorResponse,
 * и что внутренние подробности (стек, SQL, пути на диске) наружу не уходят:
 * они пишутся в лог, а пользователю возвращается общий текст.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    // originalUrl, а не url: глобальный префикс (/api) срезается из url
    // до фильтра, и в ответе оказался бы путь, которого пользователь
    // не видел. При обращении в поддержку это сбивает с толку.
    const path = request.originalUrl || request.url;

    const { body, status, logLevel } = this.toErrorResponse(exception, path);

    // 5xx — наша вина, нужен стек. 4xx — ожидаемое поведение,
    // пишем одной строкой, чтобы не забивать лог (SD-карта!).
    if (logLevel === 'error') {
      this.logger.error(
        `${request.method} ${path} → ${status} ${body.code}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    } else {
      this.logger.warn(`${request.method} ${path} → ${status} ${body.code}`);
    }

    response.status(status).json(body);
  }

  private toErrorResponse(
    exception: unknown,
    path: string,
  ): { body: ErrorResponse; status: number; logLevel: 'warn' | 'error' } {
    // 1. Доменное исключение — основной путь.
    if (isAppException(exception)) {
      return {
        body: exception.toResponse(path),
        status: exception.status,
        logLevel: exception.status >= 500 ? 'error' : 'warn',
      };
    }

    // 2. Исключение NestJS (NotFoundException для неизвестного маршрута,
    //    BadRequestException от встроенных пайпов и т.п.).
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      return {
        body: this.mapHttpException(exception, status, path),
        status,
        logLevel: status >= 500 ? 'error' : 'warn',
      };
    }

    // 3. Журнал без партиции на текущую дату — часы сервера ушли в месяц,
    //    которого нет (ADR-0008). Не «внутренняя ошибка»: причину можно назвать,
    //    и через минуту партицию создаст сервер (EventsPartitionService.checkCoverage).
    if (isMissingEventsPartition(exception)) {
      return {
        body: new AppException('common.journalUnavailable').toResponse(path),
        status: HttpStatus.SERVICE_UNAVAILABLE,
        logLevel: 'error',
      };
    }

    // 4. Всё остальное — непредвиденная ошибка. Наружу только общий текст:
    //    сообщения вроде "connection refused at 10.0.0.5" клиенту не нужны.
    return {
      body: new AppException('common.internal').toResponse(path),
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      logLevel: 'error',
    };
  }

  private mapHttpException(exception: HttpException, status: number, path: string): ErrorResponse {
    // Некорректный JSON в теле запроса Express отдаёт как BadRequest.
    if (status === HttpStatus.BAD_REQUEST && /JSON/i.test(exception.message)) {
      return new AppException('common.malformedJson').toResponse(path);
    }

    if (status === HttpStatus.NOT_FOUND) {
      return new AppException('common.notFound').toResponse(path);
    }

    if (status === HttpStatus.UNAUTHORIZED) {
      return new AppException('auth.sessionExpired').toResponse(path);
    }

    if (status === HttpStatus.FORBIDDEN) {
      return new AppException('permission.denied').toResponse(path);
    }

    if (status >= 500) {
      return new AppException('common.internal').toResponse(path);
    }

    return new AppException('common.validation').toResponse(path);
  }
}
