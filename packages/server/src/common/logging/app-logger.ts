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
 *
 * JSON — встроенный режим ConsoleLogger: контекст берётся из вызова
 * (`new Logger(Service.name)`), а стек ошибки — поле той же строки. Прежняя
 * своя разметка писала во все строки контекст по умолчанию («Reflex»), а
 * стек — отдельными строками текста мимо JSON.
 */
export class AppLogger extends ConsoleLogger {
  constructor(context: string, json: boolean) {
    super(context, { logLevels: resolveLogLevels(), json });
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
