import { AppShell, NavLink, Text } from '@mantine/core';
import { Link, useMatchRoute } from '@tanstack/react-router';
import { usePermissions } from '../../hooks/usePermission';
import { NAV_SECTIONS } from './nav-items';

/**
 * Боковое меню разделов (шаг 45).
 *
 * Пункт, на который у оператора нет права, не рендерится вовсе — раздел
 * без видимых пунктов не рендерит и заголовок группы, иначе в меню
 * оставался бы пустой подзаголовок.
 */
export function AppNavbar() {
  const permissions = usePermissions();
  const matchRoute = useMatchRoute();

  return (
    <AppShell.Navbar p="md">
      {NAV_SECTIONS.map((section) => {
        const items = section.items.filter((item) => permissions.has(item.permission));
        if (items.length === 0) return null;

        return (
          <div key={section.title ?? items[0]!.to}>
            {section.title && (
              <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb="xs" mt="md">
                {section.title}
              </Text>
            )}
            {items.map((item) => (
              <NavLink
                key={item.to}
                component={Link}
                to={item.to}
                label={item.label}
                active={Boolean(matchRoute({ to: item.to, fuzzy: true }))}
              />
            ))}
          </div>
        );
      })}
    </AppShell.Navbar>
  );
}
