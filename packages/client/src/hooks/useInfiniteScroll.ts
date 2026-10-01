import { useEffect, useRef } from 'react';

/** Подгружать заранее — за столько пикселей до конца списка, чтобы оператор не упирался в загрузку. */
const PRELOAD_MARGIN = '0px 0px 800px 0px';

/**
 * Бесконечная прокрутка: `loadMore` зовётся, когда метка в конце списка
 * подходит к экрану.
 *
 * Наблюдатель пересоздаётся после каждой загрузки (`canLoad` падает и
 * поднимается), а новый `IntersectionObserver` сразу сообщает текущее
 * положение метки: если страница не заполнила экран, следующая грузится
 * сама, без прокрутки. Пока загрузка идёт или упала (`canLoad` ложно),
 * наблюдателя нет — ни повторных запросов, ни цикла ошибок.
 */
export function useInfiniteScroll<T extends Element>(canLoad: boolean, loadMore: () => void) {
  const sentinelRef = useRef<T>(null);
  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;

  useEffect(() => {
    const node = sentinelRef.current;
    if (!canLoad || node === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMoreRef.current();
      },
      { rootMargin: PRELOAD_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canLoad]);

  return sentinelRef;
}
