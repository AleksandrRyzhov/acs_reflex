import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

/** Начинать загрузку чуть раньше, чем элемент войдёт в экран, — прокрутка не упирается в пустые места. */
const NEAR_MARGIN = '300px 0px';

/**
 * Один наблюдатель на все элементы: в ленте сотни строк, и наблюдатель на
 * каждую — сотни объектов с собственной обработкой прокрутки.
 */
let sharedObserver: IntersectionObserver | null = null;
const listeners = new Map<Element, (near: boolean) => void>();

function observer(): IntersectionObserver {
  sharedObserver ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
    },
    { rootMargin: NEAR_MARGIN },
  );
  return sharedObserver;
}

/**
 * Близко ли элемент к экрану. Ref — callback: элемент может появиться позже
 * первого рендера (строка, перерисованная с другим содержимым).
 */
export function useNearViewport<T extends Element>(): [(node: T | null) => void, boolean] {
  const [node, setNode] = useState<T | null>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    if (node === null) return;
    listeners.set(node, setNear);
    observer().observe(node);
    return () => {
      listeners.delete(node);
      observer().unobserve(node);
    };
  }, [node]);

  return [useCallback((next: T | null) => setNode(next), []), near];
}

function subscribeVisibility(onChange: () => void) {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

/** Открыта ли вкладка браузера: в свёрнутой незачем ничего грузить. */
export function usePageVisible(): boolean {
  return useSyncExternalStore(subscribeVisibility, () => document.visibilityState === 'visible');
}
