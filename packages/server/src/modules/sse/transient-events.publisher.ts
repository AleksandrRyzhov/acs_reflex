import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { ArchiveProgress, SseFrameIds, TransientEventType } from '@reflex/shared';
import { SSE_TRANSIENT_THROTTLE_MS } from './sse.constants';
import { SseHub } from './sse.hub';

/**
 * Транзитный сигнал, который публикуют модули. Список закрытый: у каждого
 * типа — свои данные кадра и свой ключ троттлинга. `sse.heartbeat` и
 * `sse.resyncRequired` сюда не входят — они адресны одному соединению
 * (`SseController`).
 */
export type TransientSignal =
  /** Один ключ на все устройства: проходов много, экрану хватает «есть новое». */
  | { readonly type: 'journal.appended' }
  /** Решён проход по датчику двери (ADR-0024): итог у уже показанной строки. Один ключ на все устройства. */
  | { readonly type: 'journal.passageDecided' }
  /**
   * Ключ — устройство (шаг 105): тревоги редки, и тревога одной двери не
   * должна ждать окна, открытого тревогой другой.
   */
  | { readonly type: 'journal.doorAlarm'; readonly deviceId: string }
  /** Тревога двери для рамки окна фотоконтроля (шаг 198): тот же ключ — устройство. */
  | { readonly type: 'photoControl.doorAlarm'; readonly deviceId: string }
  | { readonly type: 'device.statusChanged'; readonly deviceId: string }
  | { readonly type: 'device.syncProgress'; readonly deviceId: string }
  /**
   * Ключ — устройство: экран фотоконтроля перечитывает окно одного устройства,
   * а проход и его кадр (они приходят порознь, ADR-0017) схлопываются в окне.
   */
  | { readonly type: 'photoControl.passage'; readonly deviceId: string }
  /** Плановый запуск отчёта записал итог (шаг 166): список рассылок перечитывается целиком. */
  | { readonly type: 'reportDelivery.ran' }
  /** Начался или кончился разговор через терминал (шаг 176): ключ — устройство, окно видео перечитывает статус. */
  | { readonly type: 'intercom.talkChanged'; readonly deviceId: string }
  /**
   * Входящий вызов (шаг 215). Ключ — вызов: звонок соседа не ждёт окно этого.
   * `ringing` сюда не кладут — его шлёт `SseHub.sendTransientToUsers` сразу.
   * Остальные смены — этим сигналом, с общим троттлингом, и только `userIds`.
   */
  | { readonly type: 'intercom.callForMe'; readonly callId: string; readonly userIds: readonly string[] }
  /**
   * Ход задачи переноса журнала в архив (шаг 235, ADR-0047, п. 14): один ключ —
   * задача одна. Внутри окна уходит последний ход: экран перечитывает задачу.
   */
  | { readonly type: 'storage.archiveProgress'; readonly progress: ArchiveProgress };

// Компиляция падает, если в TransientSignal попадёт нетранзитный тип.
type AssertTransient<T extends TransientEventType> = T;
type _SignalTypesAreTransient = AssertTransient<TransientSignal['type']>;

type Slot = {
  timer: ReturnType<typeof setTimeout>;
  /** Сигнал, пришедший внутри окна; уйдёт по его окончании. */
  pending: TransientSignal | null;
};

/**
 * Троттлинг транзитных SSE-кадров (шаг 95, ADR-0013): не чаще одного кадра
 * за окно на ключ.
 *
 * Первый сигнал уходит сразу, остальные внутри окна схлопываются в один,
 * который уходит в конце окна. Именно так, а не «отбросить лишние»:
 * кадр — это «перечитай», и последнее изменение в окне обязано дойти, иначе
 * экран застынет на промежуточном состоянии до следующего сигнала, которого
 * может не быть.
 *
 * Без записи в БД (износ SD, stage2-devices.md, «Принятые решения»): состояние —
 * таймеры в памяти, после перезапуска клиенты всё равно переподключаются и
 * перечитывают данные (`SseProvider`).
 */
@Injectable()
export class TransientEventsPublisher implements OnModuleDestroy {
  private readonly slots = new Map<string, Slot>();
  private stopped = false;

  constructor(
    private readonly hub: SseHub,
    @Inject(SSE_TRANSIENT_THROTTLE_MS) private readonly throttleMs: number,
  ) {}

  publish(signal: TransientSignal): void {
    if (this.stopped) return;

    const key = throttleKey(signal);
    const slot = this.slots.get(key);
    if (slot) {
      slot.pending = signal;
      return;
    }

    this.send(signal);
    this.openWindow(key);
  }

  onModuleDestroy(): void {
    // Недосланное не нужно: хаб закрывает все соединения при остановке,
    // клиенты после переподключения перечитают данные сами.
    this.stopped = true;
    for (const slot of this.slots.values()) clearTimeout(slot.timer);
    this.slots.clear();
  }

  private openWindow(key: string): void {
    const timer = setTimeout(() => {
      const pending = this.slots.get(key)?.pending ?? null;
      this.slots.delete(key);
      if (pending === null) return;
      // Досланный кадр открывает новое окно: иначе поток сигналов шёл бы
      // парами «конец окна + сразу новый первый».
      this.send(pending);
      this.openWindow(key);
    }, this.throttleMs);
    // Таймер троттлинга не должен держать процесс (и поток bun test) живым.
    timer.unref?.();
    this.slots.set(key, { timer, pending: null });
  }

  private send(signal: TransientSignal): void {
    if (signal.type === 'intercom.callForMe') {
      this.hub.sendTransientToUsers(signal.type, { callId: signal.callId }, signal.userIds);
      return;
    }
    if (signal.type === 'storage.archiveProgress') {
      this.hub.broadcastTransient(signal.type, {}, signal.progress);
      return;
    }
    this.hub.broadcastTransient(signal.type, dataOf(signal));
  }
}

function throttleKey(signal: TransientSignal): string {
  if (signal.type === 'intercom.callForMe') return `${signal.type}:${signal.callId}`;
  return 'deviceId' in signal ? `${signal.type}:${signal.deviceId}` : signal.type;
}

/** Только идентификаторы — клиент инвалидирует запросы, содержимое ему не нужно (как у outbox). */
function dataOf(signal: TransientSignal): SseFrameIds {
  if ('deviceId' in signal) return { deviceId: signal.deviceId };
  return {};
}
