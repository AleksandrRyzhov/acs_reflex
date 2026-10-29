import { MantineProvider } from '@mantine/core';
import { DatesProvider } from '@mantine/dates';
import { Notifications } from '@mantine/notifications';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { setupZodLocale } from '@reflex/shared';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { setNotifyNavigator } from './lib/notify';
import { createQueryClient } from './lib/query-client';
import { SseProvider } from './lib/sse/SseProvider';
import { cssVariablesResolver, theme } from './lib/theme';
import { router } from './router';

import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import '@mantine/notifications/styles.css';
// Названия месяцев и дней календаря (@mantine/dates берёт их из dayjs).
import 'dayjs/locale/ru';
// Шрифты интерфейса — в бандле (ADR-0040): сервер в закрытой сети, CDN нет; браузер берёт только нужные подмножества.
import '@fontsource-variable/wix-madefor-display';
import '@fontsource-variable/wix-madefor-text';
// После стилей Mantine: дополнение темы ссылается на их переменные (см. lib/theme.ts).
import './styles/theme.css';

// Русские сообщения валидации: формы проверяются теми же Zod-схемами,
// что и сервер, поэтому локаль нужна и здесь.
setupZodLocale();

const queryClient = createQueryClient();

// Ссылки в нотификациях (шаг 70): Notifications вне RouterProvider, поэтому
// переход — через зарегистрированный навигатор, а не Link.
setNotifyNavigator((link) => {
  switch (link.kind) {
    case 'persona':
      return void router.navigate({ to: '/personas/$personaId', params: { personaId: link.id } });
    case 'device':
      return void router.navigate({ to: '/devices/$deviceId', params: { deviceId: link.id } });
    // Список с фильтром «Фото: не подходит» — тем, кому загрузить другое фото.
    case 'rejectedPhotos':
      return void router.navigate({ to: '/personas', search: { photo: 'rejected' } });
  }
});

const container = document.getElementById('root');
if (!container) {
  // Не пользовательская ошибка, а поломка разметки index.html:
  // текст читает разработчик в консоли, поэтому он английский
  // и в словарь UI не выносится.
  throw new Error('Root element #root not found');
}

createRoot(container).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="dark">
      <DatesProvider settings={{ locale: 'ru', firstDayOfWeek: 1 }}>
        <Notifications position="bottom-center" />
        <QueryClientProvider client={queryClient}>
          <SseProvider>
            <RouterProvider router={router} />
          </SseProvider>
        </QueryClientProvider>
      </DatesProvider>
    </MantineProvider>
  </StrictMode>,
);
