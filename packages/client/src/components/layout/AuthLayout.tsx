import { Box, Group, Stack, Text, Title } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import type { ReactNode } from 'react';
import { BrandMark } from '../icons';
import { ColorSchemeMenu } from './ColorSchemeMenu';

export interface AuthLayoutProps {
  title: string;
  subtitle?: string;
  /** Ширина колонки: 420 — вход, шире — формы активации. */
  width?: number;
  children: ReactNode;
}

/**
 * Экран без каркаса приложения: вход, активация, первичная настройка.
 *
 * Логотип над карточкой и мягкий фон — это первое, что видит заказчик
 * после установки, поэтому здесь чуть больше «воздуха», чем в рабочих экранах.
 */
export function AuthLayout({ title, subtitle, width = 420, children }: AuthLayoutProps) {
  return (
    <div className="rx-auth">
      <Box pos="fixed" top={16} right={16}>
        <ColorSchemeMenu />
      </Box>

      <Stack gap="xl" w="100%" maw={width} align="stretch">
        <Group gap={12} justify="center" wrap="nowrap">
          <BrandMark size={40} />
          <Stack gap={0}>
            <Text fw={700} size="xl" lh={1.1} style={{ letterSpacing: '-0.02em' }}>
              {UI_MESSAGES.common.appName}
            </Text>
            <Text size="sm" c="dimmed" lh={1.3}>
              {UI_MESSAGES.common.productTagline}
            </Text>
          </Stack>
        </Group>

        <div className="rx-auth-card">
          <Stack gap="lg" p={{ base: 'lg', sm: 32 }}>
            <div>
              <Title order={2}>{title}</Title>
              {subtitle && (
                <Text c="dimmed" size="sm" mt={6}>
                  {subtitle}
                </Text>
              )}
            </div>
            {children}
          </Stack>
        </div>
      </Stack>
    </div>
  );
}
