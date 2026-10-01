import { useLayoutEffect, useRef } from 'react';

const SUPPORTS_SCROLL_ANCHORING = typeof CSS !== 'undefined' && CSS.supports('overflow-anchor', 'auto');

/**
 * Строки, добавленные над прокрученным списком, не сдвигают то, что оператор
 * читает. Chromium и Firefox делают это сами (CSS scroll anchoring); здесь —
 * то же для браузеров без него: прокрутка сдвигается на прирост высоты
 * страницы, когда над прежней верхней строкой появились новые (`stillShown` —
 * прежняя верхняя осталась в списке; смена фильтров список заменяет, а не
 * дополняет). У самого верха (`scrollY` 0) сдвига нет — новые строки должны
 * быть видны.
 */
export function usePrependScrollAnchor(firstKey: string | undefined, stillShown: (key: string) => boolean) {
  const previous = useRef({ firstKey, height: 0 });

  useLayoutEffect(() => {
    if (SUPPORTS_SCROLL_ANCHORING) return;
    const height = document.documentElement.scrollHeight;
    const before = previous.current;
    if (
      before.firstKey !== undefined &&
      firstKey !== before.firstKey &&
      stillShown(before.firstKey) &&
      window.scrollY > 0 &&
      height > before.height
    ) {
      window.scrollBy(0, height - before.height);
    }
    previous.current = { firstKey, height };
  });
}
