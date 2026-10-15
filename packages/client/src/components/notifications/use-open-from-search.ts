import { useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect } from 'react';

/**
 * Ссылка из журнала отправки (шаг 167): `?open=<id>` открывает шторку правила
 * или рассылки, когда список загрузился, и убирает параметр из адреса — иначе
 * закрытая шторка открылась бы снова. Удалённого объекта нет — просто список.
 */
export function useOpenFromSearch<T extends { id: string }>(items: readonly T[] | undefined, open: (item: T) => void) {
  const { open: openId } = useSearch({ from: '/notifications' });
  const navigate = useNavigate({ from: '/notifications' });
  useEffect(() => {
    if (!openId || !items) return;
    const item = items.find((candidate) => candidate.id === openId);
    if (item) open(item);
    void navigate({ search: (prev) => ({ ...prev, open: undefined }), replace: true });
  }, [openId, items, open, navigate]);
}
