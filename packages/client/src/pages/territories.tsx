import { ActionIcon, Alert, Anchor, Button, Card, Grid, Group, Menu, Modal, Skeleton, Stack, Table, Text, Title } from '@mantine/core';
import { UI_MESSAGES, type TerritoryItem, type TerritoryLayout } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute, Link, useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import { devicesApi } from '../api/devices';
import { territoriesApi } from '../api/territories';
import { BackButton } from '../components/common/BackButton';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { IconDots, IconDoor, IconMapPin } from '../components/icons';
import { PermissionGate } from '../components/PermissionGate';
import { DevicePlacementModal } from '../components/territories/DevicePlacementModal';
import { PlacementImpactNote, placementPreviewQuery } from '../components/territories/PlacementImpactNote';
import { MovementBadge, placementMovement } from '../components/territories/MovementBadge';
import { TerritoryForm } from '../components/territories/TerritoryForm';
import { HiddenZones, ZoneList, type ZoneSelection } from '../components/territories/ZoneList';
import { usePermission } from '../hooks/usePermission';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { rootRoute } from '../routes/root';

const T = UI_MESSAGES.territories;

type Door = TerritoryLayout['doors'][number];

/** Выбранная зона — в URL: ссылка открывается сразу на ней, «назад» в браузере работает. */
const territoriesSearchSchema = z.object({
  zone: z.union([z.coerce.number().int().positive(), z.literal('none')]).optional().catch(undefined),
});

type TerritoriesSearch = z.infer<typeof territoriesSearchSchema>;

/** Что открыто в окне размещения: «Добавить дверь» в зону или изменение двери. */
type PlacementTarget = { mode: 'add'; zoneId: number } | { mode: 'edit'; door: Door };

/**
 * Экран «Территории» (шаг 132): слева зоны, справа двери выбранной зоны с
 * направлениями. Зоны и двери — одним запросом `layout` под `territories.view`:
 * у оператора может не быть `devices.view`, а переключение зоны мгновенное.
 */
function TerritoriesPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate({ from: '/territories' });
  const { zone } = territoriesRoute.useSearch();

  const layout = useQuery({ queryKey: queryKeys.territories.layout, queryFn: () => territoriesApi.layout() });

  const [zoneForm, setZoneForm] = useState<TerritoryItem | 'new' | null>(null);
  const [hiding, setHiding] = useState<TerritoryItem | null>(null);
  const [placing, setPlacing] = useState<PlacementTarget | null>(null);
  const [removing, setRemoving] = useState<Door | null>(null);

  // Кого дверь перестанет пускать, если убрать её из зоны (шаг 138) — тот же расчёт, что в окне размещения.
  const removalImpact = useQuery({
    ...placementPreviewQuery(removing?.deviceId ?? '', null),
    enabled: removing !== null,
  });

  const hide = useMutation({
    mutationFn: (id: number) => territoriesApi.hide(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.territories.all });
      notify.success(T.hidden);
      setHiding(null);
      void navigate({ search: {} });
    },
    onError: (error) => {
      // territory.inUse — текстом сервера: в нём двери и группы, из-за которых скрыть нельзя.
      setHiding(null);
      notify.error(error);
    },
  });

  const removeFromZone = useMutation({
    mutationFn: (deviceId: string) =>
      devicesApi.setPlacement(deviceId, {
        territoryId: null,
        outerTerritoryId: null,
        terminalDirection: null,
        buttonDirection: null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.territories.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(T.removedFromZone);
      setRemoving(null);
    },
  });

  const createButton = (
    <GatedButton permission="territories.manage" onClick={() => setZoneForm('new')}>
      {T.create}
    </GatedButton>
  );

  return (
    <Stack gap="md">
      <PageHeader title={T.title} description={T.description} actions={createButton} />

      {layout.isPending && (
        <Grid>
          <Grid.Col span={{ base: 12, md: 4 }}>
            <Skeleton h={320} radius="lg" />
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 8 }} visibleFrom="md">
            <Skeleton h={320} radius="lg" />
          </Grid.Col>
        </Grid>
      )}

      {layout.isError && (
        <Alert color="red" title={layout.error.message}>
          <Button variant="light" onClick={() => layout.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {layout.isSuccess && layout.data.territories.length === 0 && (
        <Stack gap="sm">
          <EmptyBlock icon={<IconMapPin size={22} />} title={T.empty} description={T.emptyHint} action={createButton} />
          {/* Все зоны скрыты — восстановить их можно и отсюда. */}
          <Card padding="sm" maw={360}>
            <HiddenZones />
          </Card>
        </Stack>
      )}

      {layout.isSuccess && layout.data.territories.length > 0 && (
        <TerritoriesLayout
          layout={layout.data}
          zone={zone}
          onEditZone={setZoneForm}
          onHideZone={setHiding}
          onPlace={setPlacing}
          onRemove={setRemoving}
        />
      )}

      <Modal
        opened={zoneForm !== null}
        onClose={() => setZoneForm(null)}
        title={zoneForm === 'new' ? T.createTitle : T.editTitle}
      >
        {zoneForm !== null && (
          <TerritoryForm
            territory={zoneForm === 'new' ? undefined : zoneForm}
            onSuccess={(saved) => {
              // Новую зону сразу выбрать: следующий шаг установщика — двери в ней.
              if (zoneForm === 'new') void navigate({ search: { zone: saved.id } });
              setZoneForm(null);
            }}
          />
        )}
      </Modal>

      {placing !== null && layout.data && (
        <DevicePlacementModal
          zones={layout.data.territories}
          doors={placing.mode === 'add' ? layout.data.doors : undefined}
          device={
            placing.mode === 'edit'
              ? { id: placing.door.deviceId, name: placing.door.deviceName, placement: placing.door.placement }
              : undefined
          }
          initialZoneId={placing.mode === 'add' ? placing.zoneId : undefined}
          onClose={() => setPlacing(null)}
        />
      )}

      <ConfirmModal
        opened={hiding !== null}
        title={T.confirmHideTitle}
        message={hiding ? T.confirmHideMessage(hiding.name) : ''}
        confirmLabel={T.hide}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={hide.isPending}
        onConfirm={() => hiding && hide.mutate(hiding.id)}
        onClose={() => setHiding(null)}
      />

      <ConfirmModal
        opened={removing !== null}
        title={T.confirmRemoveTitle}
        message={removing?.placement ? T.confirmRemoveMessage(removing.deviceName, removing.placement.territory.name) : ''}
        confirmLabel={T.removeFromZone}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={removeFromZone.isPending}
        onConfirm={() => removing && removeFromZone.mutate(removing.deviceId)}
        onClose={() => setRemoving(null)}
      >
        <PlacementImpactNote
          impact={removalImpact.data}
          error={removalImpact.error}
          lossesText={T.removeImpactLosses}
        />
      </ConfirmModal>
    </Stack>
  );
}

interface TerritoriesLayoutProps {
  layout: TerritoryLayout;
  zone: ZoneSelection | undefined;
  onEditZone: (zone: TerritoryItem) => void;
  onHideZone: (zone: TerritoryItem) => void;
  onPlace: (target: PlacementTarget) => void;
  onRemove: (door: Door) => void;
}

/**
 * Две колонки. На узком экране — одна: без выбранной зоны только список,
 * с выбранной — только её двери и «Все зоны» над ними.
 */
function TerritoriesLayout({ layout, zone, onEditZone, onHideZone, onPlace, onRemove }: TerritoriesLayoutProps) {
  const navigate = useNavigate({ from: '/territories' });
  const unplaced = layout.doors.filter((door) => door.placement === null);
  // На широком экране без выбора — первая зона, URL при этом не меняется.
  const selected: ZoneSelection = zone ?? layout.territories[0]!.id;
  const narrowShowsPanel = zone !== undefined;

  let panel: ReactNode;
  if (selected === 'none') {
    panel = <UnplacedPanel doors={unplaced} onPlace={(door) => onPlace({ mode: 'edit', door })} />;
  } else {
    const territory = layout.territories.find((item) => item.id === selected);
    panel = territory ? (
      <ZonePanel
        territory={territory}
        doors={layout.doors.filter((door) => door.placement?.territory.id === territory.id)}
        onEdit={() => onEditZone(territory)}
        onHide={() => onHideZone(territory)}
        onAddDoor={() => onPlace({ mode: 'add', zoneId: territory.id })}
        onEditDoor={(door) => onPlace({ mode: 'edit', door })}
        onRemoveDoor={onRemove}
      />
    ) : (
      // Выбранную зону скрыл другой оператор.
      <Card>
        <EmptyBlock
          icon={<IconMapPin size={22} />}
          title={T.zoneGone}
          action={
            <Button variant="default" renderRoot={(props) => <Link {...props} to="/territories" search={{}} />}>
              {T.allZones}
            </Button>
          }
        />
      </Card>
    );
  }

  return (
    <Grid>
      <Grid.Col span={{ base: 12, md: 4 }} display={{ base: narrowShowsPanel ? 'none' : 'block', md: 'block' }}>
        <ZoneList territories={layout.territories} unplacedCount={unplaced.length} selected={selected} />
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 8 }} display={{ base: narrowShowsPanel ? 'block' : 'none', md: 'block' }}>
        <Stack gap="sm">
          <BackButton hiddenFrom="md" onClick={() => void navigate({ search: {} })}>
            {T.allZones}
          </BackButton>
          {panel}
        </Stack>
      </Grid.Col>
    </Grid>
  );
}

interface ZonePanelProps {
  territory: TerritoryItem;
  doors: Door[];
  onEdit: () => void;
  onHide: () => void;
  onAddDoor: () => void;
  onEditDoor: (door: Door) => void;
  onRemoveDoor: (door: Door) => void;
}

/** Правая часть: зона и её двери с направлениями терминала и кнопки. */
function ZonePanel({ territory, doors, onEdit, onHide, onAddDoor, onEditDoor, onRemoveDoor }: ZonePanelProps) {
  const canManageZones = usePermission('territories.manage');
  const canManageDevices = usePermission('devices.manage');

  const addDoorButton = (
    <GatedButton permission="devices.manage" variant="default" onClick={onAddDoor}>
      {T.addDoor}
    </GatedButton>
  );

  return (
    <Card>
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Title order={3}>{territory.name}</Title>
            {territory.description && (
              <Text size="sm" c="dimmed">
                {territory.description}
              </Text>
            )}
          </Stack>
          <Group gap="xs" wrap="nowrap">
            {addDoorButton}
            <Menu withinPortal position="bottom-end">
              <Menu.Target>
                <ActionIcon variant="default" size="lg" aria-label={T.zoneActions}>
                  <IconDots size={18} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item disabled={!canManageZones} onClick={onEdit}>
                  {UI_MESSAGES.common.edit}
                </Menu.Item>
                <Menu.Item disabled={!canManageZones} color="red" onClick={onHide}>
                  {T.hide}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>

        {doors.length === 0 ? (
          <EmptyBlock icon={<IconDoor size={22} />} title={T.emptyZone} action={addDoorButton} />
        ) : (
          <Table.ScrollContainer minWidth={560} type="native">
            <Table highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{T.columnDevice}</Table.Th>
                  <Table.Th>{T.columnTerminal}</Table.Th>
                  <Table.Th>{T.columnButton}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {doors.map((door) => (
                  <Table.Tr key={door.deviceId}>
                    <Table.Td>
                      <DeviceName door={door} />
                    </Table.Td>
                    <Table.Td>
                      <MovementBadge movement={placementMovement(door.placement, 'terminalDirection')} />
                    </Table.Td>
                    <Table.Td>
                      <MovementBadge movement={placementMovement(door.placement, 'buttonDirection')} />
                    </Table.Td>
                    <Table.Td>
                      <Group justify="flex-end">
                        <Menu withinPortal position="bottom-end">
                          <Menu.Target>
                            <ActionIcon aria-label={UI_MESSAGES.common.actions}>
                              <IconDots size={18} />
                            </ActionIcon>
                          </Menu.Target>
                          <Menu.Dropdown>
                            <Menu.Item disabled={!canManageDevices} onClick={() => onEditDoor(door)}>
                              {T.editPlacement}
                            </Menu.Item>
                            <Menu.Item disabled={!canManageDevices} color="red" onClick={() => onRemoveDoor(door)}>
                              {T.removeFromZone}
                            </Menu.Item>
                          </Menu.Dropdown>
                        </Menu>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Stack>
    </Card>
  );
}

/** «Без зоны»: неразмещённые двери, действие — «Разместить». */
function UnplacedPanel({ doors, onPlace }: { doors: Door[]; onPlace: (door: Door) => void }) {
  return (
    <Card>
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={3}>{T.noZone}</Title>
          <Text size="sm" c="dimmed">
            {T.noZoneDescription}
          </Text>
        </Stack>

        {doors.length === 0 ? (
          <EmptyBlock icon={<IconDoor size={22} />} title={T.noUnplaced} />
        ) : (
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{T.columnDevice}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {doors.map((door) => (
                <Table.Tr key={door.deviceId}>
                  <Table.Td>
                    <DeviceName door={door} />
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      <GatedButton permission="devices.manage" size="compact-sm" variant="subtle" onClick={() => onPlace(door)}>
                        {T.place}
                      </GatedButton>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}

/** Имя устройства — ссылка на его карточку, только если карточку можно открыть. */
function DeviceName({ door }: { door: Door }) {
  const canViewDevices = usePermission('devices.view');
  if (!canViewDevices) return <Text size="sm">{door.deviceName}</Text>;
  return (
    <Anchor
      size="sm"
      // renderRoot, а не component={Link}: полиморфный component теряет типы params маршрута.
      renderRoot={(props) => <Link {...props} to="/devices/$deviceId" params={{ deviceId: door.deviceId }} />}
    >
      {door.deviceName}
    </Anchor>
  );
}

export const territoriesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/territories',
  validateSearch: (search): TerritoriesSearch => territoriesSearchSchema.parse(search),
  component: () => (
    <PermissionGate permission="territories.view" fallback={<NoAccess />}>
      <TerritoriesPage />
    </PermissionGate>
  ),
});
