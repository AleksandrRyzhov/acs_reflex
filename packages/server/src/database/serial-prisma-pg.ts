import { PrismaPg } from '@prisma/adapter-pg';

type PgAdapter = Awaited<ReturnType<PrismaPg['connect']>>;
type PgTransaction = Awaited<ReturnType<PgAdapter['startTransaction']>>;

/**
 * Адаптер Prisma, у которого запросы одной транзакции идут строго по очереди.
 *
 * Один вызов Prisma с `include` выполняет запросы связей параллельно
 * (`Promise.all` в интерпретаторе запросов), а у транзакции одно соединение.
 * pg 8 сам ставит их в очередь, но печатает DeprecationWarning: в pg@9 этой
 * очереди не будет. Очередь здесь — по одной на транзакцию; вне транзакции
 * запросы и так берут разные соединения из пула.
 */
export class SerialPrismaPg extends PrismaPg {
  override async connect(): Promise<PgAdapter> {
    const adapter = await super.connect();
    const startTransaction = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (isolationLevel) => serialize(await startTransaction(isolationLevel));
    return adapter;
  }
}

/** Подменяет запросы транзакции: следующий начинается, когда закончился предыдущий. */
export function serialize(tx: PgTransaction): PgTransaction {
  let tail: Promise<unknown> = Promise.resolve();
  const queued = <T>(run: () => Promise<T>): Promise<T> => {
    const result = tail.then(run);
    // Ошибка запроса достаётся вызывающему, очередь идёт дальше.
    tail = result.catch(() => undefined);
    return result;
  };
  const queryRaw = tx.queryRaw.bind(tx);
  const executeRaw = tx.executeRaw.bind(tx);
  tx.queryRaw = (query) => queued(() => queryRaw(query));
  tx.executeRaw = (query) => queued(() => executeRaw(query));
  return tx;
}
