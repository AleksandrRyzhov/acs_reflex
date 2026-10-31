/**
 * Исчерпывающий `switch`: новый вариант union ломает сборку в каждом месте,
 * где его не разобрали (точки выбора драйвера, ADR-0046, п. 10).
 */
export function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
