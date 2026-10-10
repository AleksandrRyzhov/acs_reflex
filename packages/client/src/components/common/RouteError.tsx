import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { Link, type ErrorComponentProps } from '@tanstack/react-router';
import { IconAlertTriangle } from '../icons';

/**
 * Сбой отрисовки экрана: вместо английской заглушки TanStack — объяснение и
 * выход. Подробности — в консоли браузера, оператору они ничего не скажут.
 *
 * Отдельный случай — не загрузилась часть интерфейса после обновления сервера
 * (старая вкладка просит файл прежней сборки): помогает только перезагрузка.
 */
export function RouteError({ error }: ErrorComponentProps) {
  const staleBuild = isChunkLoadError(error);
  return (
    <Alert color="red" icon={<IconAlertTriangle size={18} />} title={UI_MESSAGES.routing.errorTitle} maw={640}>
      <Stack gap="sm" align="flex-start">
        <Text size="sm">
          {staleBuild ? UI_MESSAGES.routing.chunkErrorDescription : UI_MESSAGES.routing.errorDescription}
        </Text>
        <Group gap="xs">
          <Button size="compact-sm" color="red" onClick={() => window.location.reload()}>
            {UI_MESSAGES.routing.reload}
          </Button>
          <Button size="compact-sm" variant="default" component={Link} to="/">
            {UI_MESSAGES.routing.toHome}
          </Button>
        </Group>
      </Stack>
    </Alert>
  );
}

/** Браузеры называют сбой динамического импорта по-разному — узнаём по тексту. */
function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(message);
}
