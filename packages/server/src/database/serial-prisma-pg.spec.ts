import { describe, expect, it } from 'bun:test';
import { expectRejects } from '../testing/expect-rejects';
import { serialize } from './serial-prisma-pg';

type Transaction = Parameters<typeof serialize>[0];

/** Транзакция-заглушка: запрос длится `ms` из текста, запоминается наибольшая параллельность. */
function fakeTransaction(): { tx: Transaction; order: string[]; maxActive: () => number } {
  let active = 0;
  let max = 0;
  const order: string[] = [];
  const run = async (sql: string): Promise<void> => {
    active += 1;
    max = Math.max(max, active);
    await Bun.sleep(Number(sql.split(':')[1] ?? 0));
    active -= 1;
    order.push(sql);
    if (sql.startsWith('fail')) throw new Error('query failed');
  };
  const tx = {
    async queryRaw(query: { sql: string }) {
      await run(query.sql);
      return { columnNames: [], columnTypes: [], rows: [] };
    },
    async executeRaw(query: { sql: string }) {
      await run(query.sql);
      return 1;
    },
  } as unknown as Transaction;
  return { tx, order, maxActive: () => max };
}

const query = (sql: string) => ({ sql, args: [], argTypes: [] });

describe('SerialPrismaPg', () => {
  it('запросы транзакции, вызванные разом, идут по одному и в порядке вызова', async () => {
    const { tx, order, maxActive } = fakeTransaction();
    const serial = serialize(tx);
    await Promise.all([serial.queryRaw(query('a:20')), serial.executeRaw(query('b:0')), serial.queryRaw(query('c:5'))]);
    expect(maxActive()).toBe(1);
    expect(order).toEqual(['a:20', 'b:0', 'c:5']);
  });

  it('ошибка запроса достаётся вызывающему и не останавливает очередь', async () => {
    const { tx, order } = fakeTransaction();
    const serial = serialize(tx);
    const failed = serial.queryRaw(query('fail:5'));
    const next = serial.executeRaw(query('after:0'));
    await expectRejects(() => failed);
    expect(await next).toBe(1);
    expect(order).toEqual(['fail:5', 'after:0']);
  });
});
