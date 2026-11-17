import { AppShell, Group, NavLink, ScrollArea, Stack, Text, UnstyledButton } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { Link, useMatchRoute } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useFeatures } from '../../hooks/useFeature';
import { usePermissions } from '../../hooks/usePermission';
import { BrandMark, IconHome } from '../icons';
import { NAV_SECTIONS, visibleNavSections } from './nav-items';

export interface AppNavbarProps {
  /** Закрыть меню после перехода — на узком экране оно перекрывает страницу. */
  onNavigate?: () => void;
  /** Низ меню на компьютере: пользователь, оформление (ShellControls). На телефоне они в шапке. */
  footer?: ReactNode;
}

/**
 * Боковое меню разделов (шаг 45).
 *
 * Пункт, на который у оператора нет права (или функция которого выключена,
 * ADR-0052), не рендерится вовсе — раздел без видимых пунктов не рендерит и
 * заголовок группы, иначе в меню оставался бы пустой подзаголовок
 * (`visibleNavSections`).
 */
export function AppNavbar({ onNavigate, footer }: AppNavbarProps) {
  const permissions = usePermissions();
  const features = useFeatures();
  const matchRoute = useMatchRoute();

  return (
    <AppShell.Navbar className="rx-navbar">
      <AppShell.Section px="md" h="var(--rx-header-height)" style={{ display: 'flex', alignItems: 'center' }}>
        <BrandLink onNavigate={onNavigate} />
      </AppShell.Section>

      <AppShell.Section grow component={ScrollArea} px="sm" pb="md">
        {/* Главная — всем вошедшим, без права; вне NAV_SECTIONS: у неё нет раздела уведомлений (ADR-0036). */}
        <div style={{ height: 8 }} />
        <NavLink
          component={Link}
          to="/"
          label={UI_MESSAGES.nav.home}
          leftSection={<IconHome size={18} />}
          active={Boolean(matchRoute({ to: '/' }))}
          onClick={onNavigate}
        />
        {visibleNavSections(NAV_SECTIONS, permissions, features).map(({ title, items }) => (
          <div key={title ?? items[0]!.to}>
            {title ? <div className="rx-nav-section">{title}</div> : null}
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
        ))}
      </AppShell.Section>

      {footer && (
        <AppShell.Section px="sm" py="sm" visibleFrom="sm" className="rx-navbar-footer-section">
          {footer}
        </AppShell.Section>
      )}
    </AppShell.Navbar>
  );
}

/** Логотип с названием — ведёт на главную. */
export function BrandLink({ onNavigate, compact = false }: Pick<AppNavbarProps, 'onNavigate'> & { compact?: boolean }) {
  return (
    <UnstyledButton component={Link} to="/" onClick={onNavigate}>
      <Group gap={10} wrap="nowrap">
        <BrandMark size={compact ? 28 : 32} />
        <Stack gap={0}>
          <Text className="rx-wordmark" size="md" lh={1.15}>
            {UI_MESSAGES.common.appName}
          </Text>
          {/* В шапке телефона подпись не помещается рядом с кнопками — только название. */}
          {!compact && (
            <Text size="xs" c="dimmed" lh={1.2}>
              {UI_MESSAGES.common.productTagline}
            </Text>
          )}
        </Stack>
      </Group>
    </UnstyledButton>
  );
}
