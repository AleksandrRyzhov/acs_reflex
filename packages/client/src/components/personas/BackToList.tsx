import { Button } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useCanGoBack, useNavigate, useRouter } from '@tanstack/react-router';

/**
 * «← К списку» — назад по истории, а не переход на /personas: фильтры,
 * поиск и страница списка живут в URL (шаг 60) и так сохраняются. Если
 * страницу открыли по прямой ссылке или в новой вкладке, возвращаться
 * некуда — тогда на список без фильтров.
 *
 * Общая для карточки (шаг 69) и массового изменения (шаг 77).
 */
export function BackToList() {
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const navigate = useNavigate();

  return (
    <Button
      variant="subtle"
      px={0}
      w="fit-content"
      onClick={() => (canGoBack ? router.history.back() : void navigate({ to: '/personas' }))}
    >
      {UI_MESSAGES.personaIdentifiers.backToList}
    </Button>
  );
}
