/**
 * Подразделение и его предки до корня — `departmentChain` для
 * `scheduleOnDate` (шаг 150). Строится в памяти из всего дерева (сотни
 * строк, один запрос), а не рекурсивным SQL на каждого сотрудника.
 *
 * Повреждённое дерево с циклом не зациклит обход: узел, который уже был,
 * обрывает цепочку (тот же приём, что `UNION` в `DepartmentsRepository`).
 */
export function departmentChain(parents: ReadonlyMap<string, string | null>, departmentId: string): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  for (let id: string | null | undefined = departmentId; id && !seen.has(id); id = parents.get(id)) {
    seen.add(id);
    chain.push(id);
  }
  return chain;
}
