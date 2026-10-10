import { Logger } from '@nestjs/common';

/** DI-токен генератора превью: e2e подменяет его, чтобы не зависеть от `vips` на машине. */
export const PHOTO_PREVIEW_GENERATOR = Symbol('PHOTO_PREVIEW_GENERATOR');

/**
 * Делает превью `output` из файла `input`. `false` — превью нет (утилиты нет,
 * ошибка, таймаут): это рабочее состояние, фото отдаётся оригиналом.
 * Исключений не бросает.
 */
export interface PhotoPreviewGenerator {
  /** Утилита на месте — health-check (шаг 81) показывает её отсутствие. */
  readonly available: boolean;
  generate(input: string, output: string): Promise<boolean>;
}

const PREVIEW_TIMEOUT_MS = 10_000;

/**
 * Превью через внешний `vipsthumbnail` (README плана: не `sharp` — нативный
 * модуль на ARM64 + Bun рискован, а отдельный процесс изолирует декодер
 * изображений от сервера). Изображение к этому моменту уже проверено
 * probeImage по заголовку: не больше 25 Мп, поэтому бомба сюда не доходит.
 */
export class VipsPreviewGenerator implements PhotoPreviewGenerator {
  private readonly logger = new Logger(VipsPreviewGenerator.name);
  /** Параметры — для unit-теста: подставить вместо vips процесс, который падает или зависает. */
  constructor(
    private readonly executable: string | null = Bun.which('vipsthumbnail'),
    private readonly timeoutMs = PREVIEW_TIMEOUT_MS,
  ) {
    if (!this.executable) {
      this.logger.warn('vipsthumbnail не найден — превью фото отключены, фото отдаются оригиналами (ADR-0010)');
    }
  }

  /** Установлен ли `vipsthumbnail` — для health-check (шаг 81). */
  get available(): boolean {
    return this.executable !== null;
  }

  async generate(input: string, output: string): Promise<boolean> {
    if (!this.executable) return false;

    try {
      const proc = Bun.spawn([this.executable, input, '--size', '256x256', '-o', `${output}[Q=85,strip]`], {
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'pipe',
        timeout: this.timeoutMs,
        killSignal: 'SIGKILL',
      });
      const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);

      if (proc.signalCode) {
        this.logger.warn(`vipsthumbnail прерван (${proc.signalCode}) — превью не создано`);
        return false;
      }
      if (exitCode !== 0) {
        // Первая строка stderr — причина; содержимого файла в ней нет.
        this.logger.warn(`vipsthumbnail завершился с кодом ${exitCode}: ${firstLine(stderr)}`);
        return false;
      }
      return true;
    } catch (error) {
      this.logger.warn(`vipsthumbnail не запустился: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }
}

function firstLine(text: string): string {
  return (text.split('\n', 1)[0] ?? '').trim().slice(0, 200);
}
