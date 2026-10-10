import { describe, expect, it, spyOn } from 'bun:test';
import { Logger, type LoggerService } from '@nestjs/common';
import { AppLogger } from './app-logger';

/** Строки, ушедшие в stdout и stderr за время `action`. */
function captureOutput(action: () => void): string[] {
  const lines: string[] = [];
  const collect = (chunk: unknown): boolean => {
    lines.push(...String(chunk).split('\n').filter((line) => line.length > 0));
    return true;
  };
  const stdout = spyOn(process.stdout, 'write').mockImplementation(collect as never);
  const stderr = spyOn(process.stderr, 'write').mockImplementation(collect as never);
  try {
    action();
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
  return lines;
}

describe('AppLogger в production (JSON)', () => {
  it('контекст — из вызова, а не контекст логгера по умолчанию', () => {
    const logger = new AppLogger('Reflex', true);
    const lines = captureOutput(() => logger.warn('Связь с устройством потеряна', 'DeviceConnections'));

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      level: 'warn',
      context: 'DeviceConnections',
      message: 'Связь с устройством потеряна',
    });
  });

  it('стек ошибки — поле той же строки JSON, а не отдельные строки текста', () => {
    const logger = new AppLogger('Reflex', true);
    const stack = 'Error: boom\n    at handler (src/x.ts:1:1)\n    at run (src/y.ts:2:2)';
    const lines = captureOutput(() => logger.error('Сбой обслуживания', stack, 'EventsPartitionService'));

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      level: 'error',
      context: 'EventsPartitionService',
      message: 'Сбой обслуживания',
      stack,
    });
  });

  it('через Logger сервиса — тот же формат с именем сервиса', () => {
    // Статический логгер — общий на процесс: вернуть прежний, иначе следующие файлы теста писали бы JSON.
    const previous = (Logger as unknown as { staticInstanceRef?: LoggerService }).staticInstanceRef;
    Logger.overrideLogger(new AppLogger('Reflex', true));
    let lines: string[];
    try {
      lines = captureOutput(() => new Logger('OutboxDispatcher').warn('Очередь растёт'));
    } finally {
      Logger.overrideLogger(previous ?? false);
    }

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ context: 'OutboxDispatcher', message: 'Очередь растёт' });
  });
});
