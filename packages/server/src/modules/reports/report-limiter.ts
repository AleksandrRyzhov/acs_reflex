import { Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { Semaphore } from '../devices/runtime/semaphore';

/** Отчётов одновременно: остальное железо Pi — проходной (ADR-0029, п. 5). */
export const REPORT_CONCURRENCY = 1;
/** Сколько отчётов могут ждать очереди; следующий — `reports.busy`. */
export const REPORT_MAX_WAITING = 2;

/**
 * Ограничитель отчётов (ADR-0029, п. 5): один считается, двое ждут, третий
 * ждущий получает `reports.busy` (503) сразу, а не висит до таймаута.
 * Семафор — из устройств как есть; перенос в `common/` — не в шаге 141.
 */
@Injectable()
export class ReportLimiter {
  private readonly semaphore = new Semaphore(REPORT_CONCURRENCY);

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.semaphore.available === 0 && this.semaphore.waiting >= REPORT_MAX_WAITING) {
      throw new AppException('reports.busy');
    }
    return this.semaphore.use(task);
  }
}
