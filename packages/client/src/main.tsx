import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { setupZodLocale } from '@reflex/shared';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createQueryClient } from './lib/query-client';
import { theme } from './lib/theme';
import { router } from './router';

import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';

// Русские сообщения валидации: формы проверяются теми же Zod-схемами,
// что и сервер, поэтому локаль нужна и здесь.
setupZodLocale();

const queryClient = createQueryClient();

const container = document.getElementById('root');
if (!container) {
  throw new Error('Не найден элемент #root');
}

createRoot(container).render(
  <StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="auto">
      <Notifications position="top-right" />
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </MantineProvider>
  </StrictMode>,
);
