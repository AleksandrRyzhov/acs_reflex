import { describe, expect, it } from 'bun:test';
import { depthFromPath, descendantsPathPrefix } from './department-path';

describe('department-path', () => {
  it('путь и глубина корня', () => {
    expect(depthFromPath('')).toBe(0);
  });

  it('путь ребёнка корня — id корня, глубина 1 (как в сидировании)', () => {
    const root = { id: 'root-id', path: '' };
    const childPath = descendantsPathPrefix(root);

    expect(childPath).toBe('root-id');
    expect(depthFromPath(childPath)).toBe(1);
  });

  it('путь внука — path родителя + его id через /, глубина 2', () => {
    const root = { id: 'root-id', path: '' };
    const child = { id: 'child-id', path: descendantsPathPrefix(root) };
    const grandchildPath = descendantsPathPrefix(child);

    expect(grandchildPath).toBe('root-id/child-id');
    expect(depthFromPath(grandchildPath)).toBe(2);
  });
});
