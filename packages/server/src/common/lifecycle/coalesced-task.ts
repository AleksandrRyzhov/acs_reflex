import type { BackgroundWork } from './background-work';

/**
 * Одна фоновая задача, вызовы которой склеиваются (шаг 232: `sweepSoon()` хранилищ).
 *
 * `trigger()` запускает проход сейчас в `BackgroundWork` владельца. Вызовы, пока
 * проход идёт, не запускают второй параллельно, а дают ровно один следующий проход
 * после текущего: новый срок хранения мог прийти, когда текущий проход уже прочитал
 * старый. Обещание `trigger()` выполняется, когда пройдены все проходы, нужные этому
 * вызову. После `work.stop()` новые проходы не начинаются.
 *
 * Задача не должна бросать: ошибку она пишет в лог сама (иначе тот, кто ждёт
 * `trigger()`, получил бы чужую ошибку прохода).
 */
export class CoalescedTask {
  private running: Promise<void> | null = null;
  private again = false;

  constructor(
    private readonly work: BackgroundWork,
    private readonly task: () => Promise<void>,
  ) {}

  trigger(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const started = this.work.run(async () => {
      do {
        this.again = false;
        await this.task();
      } while (this.again && !this.work.isStopped);
    });
    if (!started) return Promise.resolve();
    const running = started.finally(() => {
      this.running = null;
    });
    this.running = running;
    return running;
  }

  /** Проход идёт или назначен (тесты). */
  get busy(): boolean {
    return this.running !== null;
  }
}
