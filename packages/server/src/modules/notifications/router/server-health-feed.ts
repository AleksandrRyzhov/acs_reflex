import { Injectable } from '@nestjs/common';
import type { HealthProblem } from '@reflex/shared';

/** Расчёт проблем сервера — тот же, что у `GET /api/health`, без HTTP. */
export type HealthProblemsSource = (now: Date) => Promise<readonly HealthProblem[]>;

/**
 * Откуда системные рассылки берут проблемы сервера (шаг 168). HealthModule
 * сам зависит от рассылок (состояние Telegram-бота), поэтому не рассылки
 * берут HealthService, а он регистрируется здесь при старте — как транспорт в
 * очереди доставки. Тест подставляет свой источник тем же `provide`.
 */
@Injectable()
export class ServerHealthFeed {
  private source: HealthProblemsSource | null = null;

  provide(source: HealthProblemsSource): void {
    this.source = source;
  }

  /** `null` — источника нет (health не поднят). */
  problems(now: Date): Promise<readonly HealthProblem[]> | null {
    return this.source ? this.source(now) : null;
  }
}
