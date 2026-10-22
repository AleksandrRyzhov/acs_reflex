import { UI_MESSAGES, type PhotoRejectionNotice } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { personasApi } from '../../api/personas';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

const T = UI_MESSAGES.photoCheck;

/** Больше отказов подряд — одна сводная нотификация вместо стопки. */
const INDIVIDUAL_LIMIT = 3;
/** Отказы, пришедшие с паузой меньше этой, — одна серия (первая заливка терминала идёт раундами). */
const SERIES_GAP_MS = 2 * 60_000;
const SUMMARY_ID = 'photo-rejections';

/** Один отказ — одно фото у одного сотрудника в один момент, сколько бы раз его ни перечитали. */
function noticeKey(notice: PhotoRejectionNotice): string {
  return `${notice.personaId}:${notice.checkedAt}`;
}

const individualId = (key: string) => `photo-rejected-${key}`;

/**
 * Нотификация «фото не подошло для терминала» — в разделе сотрудников
 * (`PHOTO_REJECTION_SECTIONS`, ADR-0036; появятся гости — и у них). Монтируется
 * в корневом макете под `personas.view`, ничего не рисует. Устроена как
 * DoorAlarmNotifier: SSE данных не несёт, сигнал `persona.photoRejected` (или
 * `persona.photoDiscarded` — фото удалено)
 * перечитывает свежие отказы, показываются те, которых в прошлом ответе не
 * было; первый ответ только запоминается — иначе каждая перезагрузка
 * показывала бы отказы последних десяти минут заново.
 *
 * Первая заливка терминала может отклонить десятки фото раундами по
 * несколько штук. До трёх отказов серии — по нотификации на сотрудника со
 * ссылкой на карточку; дальше они сворачиваются в одну сводную со ссылкой на
 * список с фильтром «Фото: не подходит», и она растёт, а не множится.
 */
export function PhotoRejectionNotifier() {
  const rejections = useQuery({
    queryKey: queryKeys.personas.photoRejections,
    queryFn: personasApi.photoRejections,
    // После повторного входа в той же вкладке — свежий ответ, а не кэш прошлой сессии.
    refetchOnMount: 'always',
  });
  const seen = useRef<ReadonlySet<string> | null>(null);
  const series = useRef<{ keys: string[]; lastAt: number }>({ keys: [], lastAt: 0 });

  // Ушёл из раздела сотрудников — показанные отказы закрываются (ADR-0036).
  useEffect(
    () => () => {
      // Серия на момент ухода, а не на момент монтирования: series.current заменяется новой серией.
      for (const key of series.current.keys) notify.hide(individualId(key));
      notify.hide(SUMMARY_ID);
    },
    [],
  );

  useEffect(() => {
    if (!rejections.data) return;
    const previous = seen.current;
    // Только ключи текущего ответа: выпавший из окна отказ в него не вернётся.
    seen.current = new Set(rejections.data.map(noticeKey));
    if (previous === null) return;

    // Старые первыми: Mantine кладёт новую нотификацию сверху.
    const fresh = [...rejections.data].reverse().filter((notice) => !previous.has(noticeKey(notice)));
    if (fresh.length === 0) return;

    const now = Date.now();
    if (now - series.current.lastAt > SERIES_GAP_MS) series.current = { keys: [], lastAt: now };
    series.current.lastAt = now;
    series.current.keys.push(...fresh.map(noticeKey));
    const total = series.current.keys.length;

    if (total <= INDIVIDUAL_LIMIT) {
      for (const notice of fresh) {
        notify.attention({
          id: individualId(noticeKey(notice)),
          title: notice.photoRemoved ? T.noticeRemovedTitle : T.noticeTitle,
          message: (notice.photoRemoved ? T.noticeRemovedMessage : T.noticeMessage)(
            notice.fio,
            notice.deviceName,
            T.reasons[notice.reason],
          ),
          link: { kind: 'persona', id: notice.personaId },
        });
      }
      return;
    }

    for (const key of series.current.keys) notify.hide(individualId(key));
    notify.attention({
      id: SUMMARY_ID,
      title: T.noticeManyTitle,
      message: T.noticeManyMessage(total),
      link: { kind: 'rejectedPhotos' },
    });
  }, [rejections.data]);

  return null;
}
