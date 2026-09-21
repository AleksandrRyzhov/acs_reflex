import { type ArgumentMetadata, Injectable, type PipeTransform } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { type ZodType, z } from 'zod';

/**
 * Валидация входных данных Zod-схемой из пакета shared.
 *
 * Схема одна на сервер и клиент: правила не разъезжаются,
 * а типы DTO выводятся из неё же.
 *
 * ```ts
 * @Post()
 * create(@Body(new ZodValidationPipe(createPositionSchema)) dto: CreatePositionDto) {}
 * ```
 *
 * Ошибки валидации возвращаются в `fieldErrors`, чтобы клиент
 * подсветил конкретные поля формы, а не показал общий текст.
 */
@Injectable()
export class ZodValidationPipe<T extends ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown, _metadata: ArgumentMetadata): z.infer<T> {
    const result = this.schema.safeParse(value);

    if (result.success) {
      // Возвращаем разобранное значение, а не исходное: в нём применены
      // преобразования схемы (trim, coerce, значения по умолчанию).
      return result.data;
    }

    throw new AppException('common.validation', undefined, {
      fieldErrors: toFieldErrors(result.error),
      cause: result.error,
    });
  }
}

/**
 * Преобразует ошибку Zod в карту «поле → сообщение».
 *
 * Вложенные пути схлопываются в точечную нотацию (`address.city`),
 * индексы массивов сохраняются (`cards.0.number`) — клиент по этому
 * пути находит нужный элемент формы.
 *
 * На поле берётся первое сообщение: показывать пользователю сразу
 * несколько претензий к одному полю бессмысленно.
 */
function toFieldErrors(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};

  for (const issue of error.issues) {
    const path = issue.path.length > 0 ? issue.path.join('.') : '_';
    fieldErrors[path] ??= issue.message;
  }

  return fieldErrors;
}
