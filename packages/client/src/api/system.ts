import { SYSTEM_METRICS_EVENT, type SystemInfo, type SystemMetrics } from '@reflex/shared';
import { api } from './client';

export const systemApi = {
  info: () => api.get<SystemInfo>('/system'),
  metricsStream,
};

/**
 * Поток мониторинга (`GET /api/system/metrics/stream`, ADR-0028) как
 * асинхронная последовательность кадров — для `streamedQuery`. Поток живёт,
 * пока не оборван `signal`: TanStack Query обрывает его, когда вкладку
 * закрыли, и сервер перестаёт снимать показания.
 *
 * Обрыв сети `EventSource` переживает сам (переподключается); закрылся
 * совсем — сервер ответил не 200 (нет права, перезапуск) — это ошибка запроса.
 */
async function* metricsStream(signal: AbortSignal): AsyncGenerator<SystemMetrics> {
  const source = new EventSource('/api/system/metrics/stream', { withCredentials: true });
  const frames: SystemMetrics[] = [];
  let failed = false;
  let wake: (() => void) | null = null;
  const notify = (): void => {
    wake?.();
    wake = null;
  };

  source.addEventListener(SYSTEM_METRICS_EVENT, (event) => {
    frames.push(JSON.parse((event as MessageEvent<string>).data) as SystemMetrics);
    notify();
  });
  source.onerror = () => {
    if (source.readyState !== EventSource.CLOSED) return;
    failed = true;
    notify();
  };
  signal.addEventListener('abort', notify);

  try {
    while (!signal.aborted) {
      const frame = frames.shift();
      if (frame) {
        yield frame;
        continue;
      }
      if (failed) throw new Error('System metrics stream closed');
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  } finally {
    source.close();
    signal.removeEventListener('abort', notify);
  }
}
