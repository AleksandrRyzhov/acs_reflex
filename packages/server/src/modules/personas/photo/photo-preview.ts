import { Logger } from '@nestjs/common';
import { PHOTO_MAX_PIXELS } from '@reflex/shared';

/** DI-токен генератора превью: e2e подменяет его, чтобы не делать картинки там, где они не проверяются. */
export const PHOTO_PREVIEW_GENERATOR = Symbol('PHOTO_PREVIEW_GENERATOR');

/**
 * Делает превью `output` из файла `input`. `false` — превью нет (ошибка
 * декодера или записи): это рабочее состояние, фото отдаётся оригиналом.
 * Исключений не бросает.
 */
export interface PhotoPreviewGenerator {
  /** Есть чем делать превью — health-check (шаг 81) показывает, если нечем. */
  readonly available: boolean;
  generate(input: string, output: string): Promise<boolean>;
}

const PREVIEW_SIZE = 256;
const PREVIEW_QUALITY = 85;

/**
 * Превью встроенным `Bun.Image` (ADR-0010): libjpeg-turbo и spng внутри Bun,
 * без внешней утилиты и без новой зависимости. Работа идёт в потоке Bun, а не
 * в JS-потоке сервера.
 *
 * - JPEG уменьшается уже при декодировании (масштаб IDCT M/8): фото 25 Мп
 *   не разворачивается в память целиком.
 * - `maxPixels` — вторая защита от бомбы после probeImage: декодер откажет по
 *   заголовку, до выделения памяти.
 * - Поворот по EXIF — по умолчанию; метаданные (EXIF, GPS) в превью не попадают.
 */
export class BunPreviewGenerator implements PhotoPreviewGenerator {
  private readonly logger = new Logger(BunPreviewGenerator.name);
  readonly available = true;

  async generate(input: string, output: string): Promise<boolean> {
    try {
      await new Bun.Image(Bun.file(input), { maxPixels: PHOTO_MAX_PIXELS })
        .resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: PREVIEW_QUALITY })
        .write(output);
      return true;
    } catch (error) {
      // Код ошибки декодера; содержимого файла в нём нет.
      this.logger.warn(`Превью не создано: ${imageErrorCode(error)}`);
      return false;
    }
  }
}

/**
 * Код отказа `Bun.Image` (`ERR_IMAGE_DECODE_FAILED`, `ENOENT` …) — или
 * сообщение, если кода нет. Общий с лицом для терминала (devices/faces).
 */
export function imageErrorCode(error: unknown): string {
  if (error instanceof Error) return (error as NodeJS.ErrnoException).code ?? error.message;
  return String(error);
}
