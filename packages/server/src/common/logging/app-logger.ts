import { ConsoleLogger, type LogLevel } from '@nestjs/common';

/**
 * Логгер приложения.
 *
 * Пишет только в stdout/stderr — никогда в файл. На боевом сервере
 * вывод собирает journald (systemd), который сам отвечает за ротацию
 * и ограничение объёма. Собственная запись в файл на SD-карте
 * означала бы постоянный износ носителя.
 *
 * В production формат — одна строка JSON на запись: такие логи
 * удобно фильтровать через journalctl и разбирать автоматически.
 * В разработке — читаемый вывод NestJS с цветами.
 */
export class AppLogger extends ConsoleLogger {
  constructor(context: string, private readonly json: boolean) {
    super(context, { logLevels: resolveLogLevels() });
  }

  protected override formatMessage(
    logLevel: LogLevel,
    message: unknown,
    _pidMessage: string,
    _formattedLogLevel: string,
    contextMessage: string,
    timestampDiff: string,
  ): string {
    if (!this.json) {
      return super.formatMessage(
        logLevel,
        message,
        _pidMessage,
        _formattedLogLevel,
        contextMessage,
        timestampDiff,
      );
    }

    return `${JSON.stringify({
      time: new Date().toISOString(),
      level: logLevel,
      context: this.context,
      message: typeof message === 'string' ? message : String(message),
    })}\n`;
  }
}

/**
 * Уровни логирования по окружению.
 *
 * В production отключены debug и verbose: на проходной с 40 устройствами
 * подробный лог — это лишняя нагрузка и шум, а не польза.
 */
function resolveLogLevels(): LogLevel[] {
  const env = process.env.NODE_ENV ?? 'development';

  if (env === 'production') {
    return ['error', 'warn', 'log'];
  }

  if (env === 'test') {
    // В тестах нужен только сигнал о настоящих проблемах.
    return ['error', 'warn'];
  }

  return ['error', 'warn', 'log', 'debug', 'verbose'];
}

/** Создаёт логгер для текущего окружения. */
export function createAppLogger(context = 'Reflex'): AppLogger {
  return new AppLogger(context, process.env.NODE_ENV === 'production');
}
