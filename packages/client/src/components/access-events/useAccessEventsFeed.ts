import { ACCESS_EVENTS_PAGE_SIZE, encodeAccessEventsCursor, type AccessEventEntry, type AccessEventsPage } from '@reflex/shared';
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { accessEventsApi, type AccessEventsListParams } from '../../api/access-events';
import { accessEventCursor, accessEventKey, mergeNewestFirst, newestOf } from '../../lib/access-events-feed';
import { queryKeys } from '../../lib/query-keys';

type ListData = InfiniteData<AccessEventsPage, string | null>;

/**
 * Хвост догружается не дальше стольких страниц. Новых больше (терминал
 * догнал журнал за долгий обрыв) — лента начинается заново с верха: дыра
 * между хвостом и списком была бы хуже.
 */
const TAIL_MAX_PAGES = 5;
/**
 * Экран поста охраны открыт сутками, и живая лента без предела росла бы до
 * тысяч строк в DOM. Длиннее этого у верха экрана — сворачивается до первой
 * страницы; остальное снова подгрузит прокрутка.
 */
const COMPACT_THRESHOLD = ACCESS_EVENTS_PAGE_SIZE * 4;
/** «У верха» — свёрнутые строки и так ниже экрана, оператор их не читает. */
const NEAR_TOP_PX = 400;

const EMPTY: AccessEventEntry[] = [];

/**
 * Журнал проходов — живая лента (заменила кнопку «Новых событий: N» шага 104).
 *
 * Две выборки одних фильтров, обе упорядочены сервером:
 * - `list` — страницы по keyset-курсору вниз (бесконечная прокрутка);
 * - `tail` — новые строки над верхней показанной. Сигнал
 *   `accessEvents.appended` только инвалидирует этот ключ (карта SSE), а
 *   запрос берёт у сервера `after` = верхняя строка — обычно одну-две
 *   строки, а не первую страницу заново.
 *
 * Хвост — отдельный запрос, а не дописывание в кэш `list`: `fetchNextPage`
 * собирает страницы из снимка кэша на момент своего старта, и строки,
 * дописанные во время подгрузки, она бы затёрла.
 *
 * Фильтрует и сортирует только сервер; клиент лишь сливает две выборки по
 * первичному ключу (`mergeNewestFirst`). Проход, пришедший с опозданием
 * (догон после обрыва) со временем ниже верхней строки, в хвост не попадает —
 * он встанет на своё место при следующем перечитывании списка, как и раньше.
 */
export function useAccessEventsFeed(params: AccessEventsListParams, live: boolean) {
  const queryClient = useQueryClient();
  const listKey = queryKeys.accessEvents.list(params);
  const tailKey = queryKeys.accessEvents.newer(params);

  const list = useInfiniteQuery({
    queryKey: listKey,
    queryFn: ({ pageParam }) => accessEventsApi.list({ ...params, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => (lastPage.nextCursor ? encodeAccessEventsCursor(lastPage.nextCursor) : undefined),
  });

  const tail = useQuery({
    queryKey: tailKey,
    queryFn: async (): Promise<AccessEventEntry[]> => {
      const head = newestOf(
        queryClient.getQueryData<AccessEventEntry[]>(tailKey)?.[0],
        queryClient.getQueryData<ListData>(listKey)?.pages[0]?.items[0],
      );
      const fetched = await fetchNewer(params, head);

      if (fetched.restart) {
        // Отменить подгрузку следующей страницы: она дописала бы старые страницы поверх новой.
        await queryClient.cancelQueries({ queryKey: listKey, exact: true });
        queryClient.setQueryData<ListData>(listKey, { pages: [fetched.restart], pageParams: [null] });
        return EMPTY;
      }
      // Хвост перечитывается после ожидания: его могли свернуть в список, пока шёл запрос.
      return mergeNewestFirst(fetched.items, queryClient.getQueryData<AccessEventEntry[]>(tailKey) ?? EMPTY);
    },
    // Открытие страницы проверку не запускает — первую страницу только что
    // прочитал список; первый запрос — по первому сигналу.
    initialData: EMPTY,
    staleTime: Infinity,
    // Период в прошлом не пополняется; пока список не загружен, верхней строки нет.
    enabled: live && list.data !== undefined,
  });

  const listRows = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? EMPTY, [list.data]);
  const tailRows = tail.data;
  const rows = useMemo(() => mergeNewestFirst(tailRows, listRows), [tailRows, listRows]);
  const fresh = useMemo(() => new Set(tailRows.map(accessEventKey)), [tailRows]);

  // Свёртка у верха экрана: хвост и первые строки — одной первой страницей.
  useEffect(() => {
    if (tailRows.length === 0 || rows.length <= COMPACT_THRESHOLD || window.scrollY > NEAR_TOP_PX) return;
    // Идущая подгрузка дописала бы старые страницы поверх свёрнутой.
    if (queryClient.isFetching({ queryKey: listKey, exact: true }) > 0) return;

    const kept = rows.slice(0, ACCESS_EVENTS_PAGE_SIZE);
    const last = kept.at(-1)!;
    queryClient.setQueryData<ListData>(listKey, {
      pages: [{ items: kept, nextCursor: { occurredAt: last.occurredAt, deviceId: last.deviceId, serialNo: last.serialNo } }],
      pageParams: [null],
    });
    queryClient.setQueryData<AccessEventEntry[]>(tailKey, EMPTY);
    // listKey и tailKey — производные params; rows меняется вместе с хвостом.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tailRows]);

  return { list, rows, fresh };
}

interface Newer {
  /** Новые строки, новые сверху. */
  items: AccessEventEntry[];
  /** Новых больше, чем догружается, — эта страница становится первой страницей списка. */
  restart?: AccessEventsPage;
}

/** Строки выше `head`; нет `head` (список пуст) — первая страница тех же фильтров. */
async function fetchNewer(params: AccessEventsListParams, head: AccessEventEntry | undefined): Promise<Newer> {
  const after = head ? accessEventCursor(head) : undefined;
  const first = await accessEventsApi.list({ ...params, after });
  if (first.nextCursor === null) return { items: first.items };
  if (after === undefined) return { items: [], restart: first };

  const items = [...first.items];
  let cursor = first.nextCursor;
  for (let page = 1; page < TAIL_MAX_PAGES; page++) {
    const next = await accessEventsApi.list({ ...params, after, cursor: encodeAccessEventsCursor(cursor) });
    items.push(...next.items);
    if (next.nextCursor === null) return { items };
    cursor = next.nextCursor;
  }
  return { items: [], restart: first };
}
