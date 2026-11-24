import type { Response } from 'express';

/**
 * Fires when the browser goes before the answer (step 219): «Отмена», the
 * window closed, the page left. `close` without a finished answer — the
 * connection is gone; a sent answer also closes, but too late to matter.
 */
export function abandonedBy(response: Response): AbortSignal {
  const abandoned = new AbortController();
  if (response.destroyed) abandoned.abort();
  response.once('close', () => {
    if (!response.writableFinished) abandoned.abort();
  });
  return abandoned.signal;
}
