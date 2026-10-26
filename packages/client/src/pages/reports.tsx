import { Card, Group, SimpleGrid, Stack, Text, Title, Tooltip } from '@mantine/core';
import {
  PERMISSION_CATALOG,
  REPORT_CATALOG,
  REPORT_MESSAGES,
  UI_MESSAGES,
  type ReportGroup,
  type ReportType,
} from '@reflex/shared';
import { Link } from '@tanstack/react-router';
import type { ComponentType } from 'react';
import { PermissionGate } from '../components/PermissionGate';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { IconClock, IconDoor, IconShieldCheck, type IconProps } from '../components/icons';
import { ReportPresetsSection } from '../components/reports/ReportPresetsSection';
import { usePermissions } from '../hooks/usePermission';

const T = UI_MESSAGES.reports;

/** Порядок разделов каталога. */
const GROUPS: readonly ReportGroup[] = ['presence', 'workTime', 'security'];

const GROUP_ICONS: Record<ReportGroup, ComponentType<IconProps>> = {
  presence: IconDoor,
  workTime: IconClock,
  security: IconShieldCheck,
};

const REPORT_TYPES = Object.keys(REPORT_CATALOG) as ReportType[];

/**
 * Каталог отчётов (шаг 144): разделы по `group` каталога, в каждом —
 * карточки. Отчёт без права — на месте, но неактивен с подсказкой, какое
 * право нужно. Новый отчёт появляется здесь сам — строкой `REPORT_CATALOG`.
 * Сверху — «Мои отчёты» (шаг 147), если они есть.
 */
function ReportsPage() {
  const permissions = usePermissions();

  return (
    <Stack gap="lg">
      <PageHeader title={T.title} description={T.description} />

      <ReportPresetsSection />

      {GROUPS.map((group) => {
        const types = REPORT_TYPES.filter((type) => REPORT_CATALOG[type].group === group);
        if (types.length === 0) return null;
        const Icon = GROUP_ICONS[group];

        return (
          <Stack key={group} gap="sm">
            {/* Иконка — у раздела, а не на каждой карточке: одинаковая плашка в каждой карточке раздела ничего не различала. */}
            <Group gap={8} wrap="nowrap">
              <span className="rx-section-icon">
                <Icon size={18} />
              </span>
              <Title order={4}>{REPORT_MESSAGES.groups[group]}</Title>
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
              {types.map((type) => {
                const permission = REPORT_CATALOG[type].permission;
                const body = (
                  <Stack gap={4} style={{ minWidth: 0 }}>
                    <Text fw={600}>{REPORT_MESSAGES.types[type].title}</Text>
                    <Text size="sm" c="dimmed" lineClamp={2}>
                      {REPORT_MESSAGES.types[type].description}
                    </Text>
                  </Stack>
                );

                return permissions.has(permission) ? (
                  <Card
                    key={type}
                    withBorder
                    padding="md"
                    className="rx-report-card"
                    renderRoot={(props) => <Link {...props} to="/reports/$reportType" params={{ reportType: type }} search={{}} />}
                  >
                    {body}
                  </Card>
                ) : (
                  <Tooltip key={type} label={T.needPermission(PERMISSION_CATALOG[permission].title)}>
                    <Card withBorder padding="md" className="rx-report-card" data-disabled aria-disabled>
                      {body}
                    </Card>
                  </Tooltip>
                );
              })}
            </SimpleGrid>
          </Stack>
        );
      })}
    </Stack>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function ReportsRouteComponent() {
  return (
    <PermissionGate permission="reports.view" fallback={<NoAccess />}>
      <ReportsPage />
    </PermissionGate>
  );
}
