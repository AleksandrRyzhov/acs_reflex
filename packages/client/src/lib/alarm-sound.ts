/**
 * Звук тревоги двери (аудит 2026-10): раньше тревога была только
 * нотификацией — охранник, отвернувшийся от монитора, её не замечал.
 * Синтез через Web Audio: ни файла, ни зависимости.
 *
 * Выключатель — на браузер (localStorage): у поста свой компьютер, и
 * включённый в одном месте звук не должен звучать на остальных.
 *
 * По умолчанию выключен (решение заказчика 2026-10-18, ADR-0036): звучит
 * только там, где его включили колокольчиком в шапке, — на посту, — а не у
 * каждого, кто открыл журнал. Хранилище недоступно — выключен.
 */
const STORAGE_KEY = 'rx-alarm-sound';

let context: AudioContext | null = null;
/** Выбор до перезагрузки страницы — когда хранилище недоступно. */
let chosen: boolean | null = null;

export function isAlarmSoundEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on';
  } catch {
    return chosen ?? false;
  }
}

export function setAlarmSoundEnabled(enabled: boolean): void {
  chosen = enabled;
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Приватный режим или запрет хранилища: выключатель действует до перезагрузки страницы.
  }
}

/**
 * Три двухтональных сигнала (880/660 Гц) около полутора секунд: слышно из
 * соседней комнаты и не похоже на системные звуки. Браузер не даёт звучать
 * странице без жеста пользователя — но оператор уже входил и кликал.
 */
export function playAlarmSound(): void {
  if (!isAlarmSoundEnabled()) return;
  try {
    context ??= new AudioContext();
    void context.resume();
    const audio = context;
    const start = audio.currentTime;
    for (let beep = 0; beep < 3; beep++) {
      for (const [offset, frequency] of [
        [0, 880],
        [0.18, 660],
      ] as const) {
        const at = start + beep * 0.45 + offset;
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        oscillator.type = 'square';
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.2, at + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.17);
        oscillator.connect(gain).connect(audio.destination);
        oscillator.start(at);
        oscillator.stop(at + 0.18);
      }
    }
  } catch {
    // Нет Web Audio или браузер не разрешил звук — остаётся нотификация.
  }
}
