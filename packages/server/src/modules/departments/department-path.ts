/**
 * Правило формата (см. шаг 47 и сидирование в activation.seed.ts):
 * `path` — id предков от корня до родителя через `/`, без самого узла;
 * у корня `path = ''`. `depth` — число предков, т.е. число сегментов в `path`.
 */

/** Префикс path у потомков узла: путь узла плюс он сам. */
export function descendantsPathPrefix(node: { id: string; path: string }): string {
  return node.path ? `${node.path}/${node.id}` : node.id;
}

/** Глубина по path: '' → 0, 'a' → 1, 'a/b' → 2. */
export function depthFromPath(path: string): number {
  return path ? path.split('/').length : 0;
}
