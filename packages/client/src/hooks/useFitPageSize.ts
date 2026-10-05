import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Оценки до первой отрисовки таблицы: строка и «обвязка» (заголовок, рамка)
 * при `verticalSpacing="sm"` — замерены в браузере. Если оценка совпала
 * с отрисовкой, первая страница грузится одним запросом, а не двумя.
 */
const FALLBACK_ROW_HEIGHT = 53;
const FALLBACK_CHROME_HEIGHT = 46;

interface FitPageSizeOptions {
  /** Место под всем, что ниже таблицы: пагинация, отступ между ними, нижнее поле страницы. */
  reserve: number;
  min: number;
  max: number;
}

/**
 * Сколько строк таблицы помещается от верха контейнера до низа окна, чтобы
 * список не приходилось прокручивать. Высоты строки и заголовка берутся
 * с уже отрисованной таблицы внутри контейнера, до неё — оценкой.
 *
 * Пересчёт — при изменении окна и любого размера `body`: над таблицей могут
 * появиться баннер или плашки фильтра. Смена числа строк сама по себе
 * верх контейнера не двигает, поэтому пересчёт не зацикливается.
 *
 * `null` — пока контейнер не измерен: запрос списка до этого не делается,
 * иначе первая страница загрузилась бы дважды.
 */
export function useFitPageSize<T extends HTMLElement>({ reserve, min, max }: FitPageSizeOptions) {
  const containerRef = useRef<T>(null);
  const [pageSize, setPageSize] = useState<number | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (container === null) return;

    const compute = () => {
      const { rowHeight, chromeHeight } = measureTable(container);
      const top = container.getBoundingClientRect().top;
      const available = window.innerHeight - top - reserve - chromeHeight;
      const rows = Math.floor(available / rowHeight);
      setPageSize(Math.min(max, Math.max(min, rows)));
    };

    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(document.body);
    window.addEventListener('resize', compute);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', compute);
    };
  }, [reserve, min, max]);

  return { containerRef, pageSize };
}

/**
 * «Обвязка» — всё в контейнере, кроме строк данных: заголовок таблицы,
 * рамка, горизонтальная полоса прокрутки на узком экране.
 */
function measureTable(container: HTMLElement): { rowHeight: number; chromeHeight: number } {
  const body = container.querySelector('tbody');
  const rowCount = body?.rows.length ?? 0;
  if (body === null || rowCount === 0) {
    return { rowHeight: FALLBACK_ROW_HEIGHT, chromeHeight: FALLBACK_CHROME_HEIGHT };
  }
  const bodyHeight = body.getBoundingClientRect().height;
  return {
    rowHeight: bodyHeight / rowCount,
    chromeHeight: container.getBoundingClientRect().height - bodyHeight,
  };
}
