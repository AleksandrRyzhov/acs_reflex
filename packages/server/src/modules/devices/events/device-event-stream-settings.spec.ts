import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_DEVICE_EVENT_STREAM_SETTINGS,
  DEFAULT_STREAM_SILENCE_MS,
  streamSilenceMs,
} from './device-event-streams';

describe('streamSilenceMs', () => {
  test('дефолт считается из полей настроек, а не из отдельного магического числа', () => {
    const { heartbeatSeconds, heartbeatLateSeconds, silentHeartbeats } = DEFAULT_DEVICE_EVENT_STREAM_SETTINGS;
    expect(DEFAULT_STREAM_SILENCE_MS).toBe((heartbeatSeconds + heartbeatLateSeconds) * silentHeartbeats * 1000);
    expect(streamSilenceMs(DEFAULT_DEVICE_EVENT_STREAM_SETTINGS)).toBe(DEFAULT_STREAM_SILENCE_MS);
  });

  test('оверрайд полей меняет бюджет', () => {
    expect(
      streamSilenceMs({ heartbeatSeconds: 10, heartbeatLateSeconds: 0, silentHeartbeats: 3 }),
    ).toBe(30_000);
  });
});
