import { AppShell, Group, NavLink, ScrollArea, Stack, Text, UnstyledButton } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { Link, useMatchRoute } from '@tanstack/react-router';
import { usePermissions } from '../../hooks/usePermission';
import { BrandMark } from '../icons';
import { NAV_SECTIONS } from './nav-items';

export interface AppNavbarProps {
  /** Закрыть меню после перехода — на узком экране оно перекрывает страницу. */
  onNavigate?: () => void;
}

/**
 * Боковое меню разделов (шаг 45).
 *
 * Пункт, на который у оператора нет права, не рендерится вовсе — раздел
 * без видимых пунктов не рендерит и заголовок группы, иначе в меню
 * оставался бы пустой подзаголовок.
 */
export function AppNavbar({ onNavigate }: AppNavbarProps) {
  const permissions = usePermissions();
  const matchRoute = useMatchRoute();

  return (
    <AppShell.Navbar className="rx-navbar">
      <AppShell.Section px="md" h="var(--rx-header-height)" style={{ display: 'flex', alignItems: 'center' }}>
        <BrandLink onNavigate={onNavigate} />
      </AppShell.Section>

      <AppShell.Section grow component={ScrollArea} px="sm" pb="md">
        {NAV_SECTIONS.map((section) => {
          const items = section.items.filter((item) => permissions.has(item.permission));
          if (items.length === 0) return null;

          return (
            <div key={section.title ?? items[0]!.to}>
              {section.title ? <div className="rx-nav-section">{section.title}</div> : <div style={{ height: 8 }} />}
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  component={Link}
                  to={item.to}
                  label={item.label}
                  leftSection={<item.icon size={18} />}
                  active={Boolean(matchRoute({ to: item.to, fuzzy: true }))}
                  onClick={onNavigate}
                />
              ))}
            </div>
          );
        })}
      </AppShell.Section>
    </AppShell.Navbar>
  );
}

/** Логотип с названием — ведёт на главную. */
export function BrandLink({ onNavigate }: AppNavbarProps) {
  return (
    <UnstyledButton component={Link} to="/" onClick={onNavigate}>
      <Group gap={10} wrap="nowrap">
        <BrandMark size={32} />
        <Stack gap={0}>
          <Text fw={700} size="md" lh={1.15} style={{ letterSpacing: '-0.01em' }}>
            {UI_MESSAGES.common.appName}
          </Text>
          <Text size="xs" c="dimmed" lh={1.2}>
            {UI_MESSAGES.common.productTagline}
          </Text>
        </Stack>
      </Group>
    </UnstyledButton>
  );
}
