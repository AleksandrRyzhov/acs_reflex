import { encodeMediaJsonFrame, MEDIA_FRAME_HEADER_BYTES, MEDIA_FRAME_TYPES, type MediaEndReason } from '@reflex/shared';

/** То, что зрителю нужно от ответа HTTP; Express `Response` подходит как есть. */
export interface MediaSink {
  /** `false` — буфер ответа полон: дальше писать только после `drain`. */
  write(chunk: Uint8Array): boolean;
  on(event: 'drain', listener: () => void): unknown;
  end(): unknown;
  destroy(): unknown;
}

interface BacklogItem {
  readonly timestamp8k: number;
  readonly frame: Uint8Array;
}

/**
 * Один открытый поток видео (шаг 175). Кадры приходят уже собранными — один
 * буфер на всех зрителей устройства; здесь решается, что из них уходит этому.
 *
 * - До `init` и ключевого кадра видео не идёт, звук — только после `init`.
 * - **Затор** (`write` вернул `false`): видео до `drain` выбрасывается, после —
 *   ждём ключевой кадр (P-кадр без опоры декодер рисует мусором); звук копится
 *   не дольше `audioBacklogMs` и уходит по `drain`. Ключевой кадр больше буфера
 *   ответа (16 КБ) сам даёт `false` и почти сразу `drain` — видео при этом не
 *   теряется, и ключевой кадр не нужен.
 * - Затор дольше `slowViewerMs` — `isSlow`: сессия закрывает зрителя, остальные
 *   получают кадры как шли.
 */
export class MediaViewer {
  /** `init`, который зритель получил последним; `null` — ещё не получал (или после переподключения). */
  private init: Uint8Array | null = null;
  private needKeyframe = true;
  private congestedSince: number | null = null;
  private backlog: BacklogItem[] = [];
  private ended = false;

  constructor(
    readonly id: string,
    readonly userId: string,
    private readonly sink: MediaSink,
    private readonly limits: { readonly audioBacklogMs: number; readonly slowViewerMs: number },
    /** Нет функции — звук слышен. Вызов до ответа передаёт «нет» (шаг 215): превью без звука. */
    private readonly hearsAudio?: () => boolean,
  ) {
    sink.on('drain', () => this.onDrain());
  }

  /** Кадр видео; `init` — текущий кадр `init` сессии (у ключевого кадра — по его SPS). */
  video(frame: Uint8Array, keyframe: boolean, init: Uint8Array): void {
    if (this.ended) return;
    if (this.congestedSince !== null) {
      this.needKeyframe = true;
      return;
    }
    if (this.needKeyframe && !keyframe) return;
    if (keyframe && init !== this.init) {
      this.send(init);
      this.init = init;
    }
    this.needKeyframe = false;
    this.send(frame);
  }

  /** Новый зритель работающей сессии: `init` и кэш группы кадров (IDR и что за ним) сразу. */
  replay(init: Uint8Array, frames: readonly Uint8Array[]): void {
    this.send(init);
    this.init = init;
    this.needKeyframe = false;
    for (const frame of frames) this.send(frame);
  }

  audio(frame: Uint8Array, timestamp8k: number, clockRate: number): void {
    if (this.ended || this.init === null || (this.hearsAudio !== undefined && !this.hearsAudio())) return;
    if (this.congestedSince === null) {
      this.send(frame);
      return;
    }
    this.backlog.push({ timestamp8k, frame });
    // Конец звука в накопленном — метка последнего куска плюс его отсчёты (µ-law — байт на отсчёт).
    const end = timestamp8k + frame.length - MEDIA_FRAME_HEADER_BYTES;
    const span = (clockRate * this.limits.audioBacklogMs) / 1000;
    while (this.backlog.length > 0 && ((end - this.backlog[0]!.timestamp8k) >>> 0) > span) this.backlog.shift();
  }

  /** Служебный кадр без данных (heartbeat, reconnecting); в затор не пишется — соединение и так живо. */
  signal(frame: Uint8Array): void {
    if (this.ended || this.congestedSince !== null) return;
    this.send(frame);
  }

  /** Связь с терминалом пропала: после переподключения — снова `init` и ключевой кадр. */
  reset(): void {
    this.init = null;
    this.needKeyframe = true;
    this.backlog = [];
  }

  isSlow(now: number): boolean {
    return this.congestedSince !== null && now - this.congestedSince >= this.limits.slowViewerMs;
  }

  /**
   * Последний кадр `end` и закрытие. Зритель в заторе кадр не прочтёт, а
   * `end()` ждал бы, пока он прочтёт буфер, — соединение просто рвётся.
   */
  end(reason: MediaEndReason): void {
    if (this.ended) return;
    this.ended = true;
    this.backlog = [];
    try {
      if (this.congestedSince !== null) {
        this.sink.destroy();
        return;
      }
      this.sink.write(encodeMediaJsonFrame(MEDIA_FRAME_TYPES.end, { reason }));
      this.sink.end();
    } catch {
      // Соединение уже мертво — его уберёт 'close' на запросе.
    }
  }

  private send(frame: Uint8Array): void {
    let accepted: boolean;
    try {
      accepted = this.sink.write(frame);
    } catch {
      // Соединение уже мертво — его уберёт 'close' на запросе.
      return;
    }
    if (!accepted && this.congestedSince === null) this.congestedSince = performance.now();
  }

  private onDrain(): void {
    if (this.ended) return;
    this.congestedSince = null;
    while (this.backlog.length > 0 && this.congestedSince === null) this.send(this.backlog.shift()!.frame);
  }
}
