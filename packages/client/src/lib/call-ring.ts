/**
 * Звонок домофона у адресата (шаг 179): две мягкие ноты раз в 2 с, пока
 * вызов звонит. Синтез через Web Audio по образцу `alarm-sound.ts` — ни
 * файла, ни зависимости; синус, а не меандр: это телефон, а не сирена.
 *
 * Выключатель свой, а не колокольчик тревог: тот виден только с правом на
 * журнал и по умолчанию выключен (ADR-0036), а адресатом бывает любой.
 * Звонок по умолчанию **включён** — вызов адресован лично; выключают в меню
 * пользователя. Хранилище недоступно — включён.
 *
 * Звонит одна вкладка браузера: замок `navigator.locks` берёт первая, остальные
 * ждут его; закрыли звенящую вкладку — звонит следующая.
 */
const STORAGE_KEY = 'rx-call-ring';
const LOCK_NAME = 'rx-call-ring';
const PERIOD_MS = 2_000;
const NOTES = [
  [0, 659.25],
  [0.22, 523.25],
] as const;

let context: AudioContext | null = null;
let chosen: boolean | null = null;

export function isCallRingEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return chosen ?? true;
  }
}

export function setCallRingEnabled(enabled: boolean): void {
  chosen = enabled;
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Приватный режим: выключатель действует до перезагрузки страницы.
  }
}

/** Браузер не дал звук без жеста пользователя: карточка просит нажать на неё. */
export function isCallRingBlocked(): boolean {
  return context !== null && context.state !== 'running';
}

/** Жест пользователя (нажатие на карточку): разрешить звук. */
export function unlockCallRing(): Promise<void> {
  try {
    context ??= new AudioContext();
    return context.resume();
  } catch {
    return Promise.resolve();
  }
}

/** Один раз две ноты — и для проверки звука из меню. */
export function playCallRingOnce(): void {
  try {
    context ??= new AudioContext();
    void context.resume().catch(() => undefined);
    const audio = context;
    const start = audio.currentTime + 0.02;
    for (const [offset, frequency] of NOTES) {
      const at = start + offset;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(at);
      oscillator.stop(at + 0.42);
    }
  } catch {
    // Нет Web Audio — остаются карточка и уведомление.
  }
}

/**
 * Звонить, пока не вызвана возвращённая функция. Выключатель читается на
 * каждой ноте: выключили в меню посреди звонка — замолкает сразу.
 */
export function startCallRing(): () => void {
  const controller = new AbortController();
  let timer: ReturnType<typeof setInterval> | undefined;
  let release: (() => void) | undefined;

  const ring = () => {
    if (isCallRingEnabled()) playCallRingOnce();
  };
  const begin = () => {
    ring();
    timer = setInterval(ring, PERIOD_MS);
  };

  const locks = typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : null;
  if (locks) {
    locks
      .request(LOCK_NAME, { signal: controller.signal }, () => {
        begin();
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      })
      .catch(() => undefined);
  } else {
    begin();
  }

  return () => {
    controller.abort();
    clearInterval(timer);
    release?.();
  };
}
