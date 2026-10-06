import {
  ActionIcon,
  Button,
  Card,
  Drawer,
  Group,
  Menu,
  Stack,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { UI_MESSAGES, departmentPathNames, type PersonaDetail } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { personasApi } from '../../../api/personas';
import { usePermission } from '../../../hooks/usePermission';
import { formatDateTime } from '../../../lib/format';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { ConfirmModal } from '../../common/ConfirmModal';
import { PermissionGate } from '../../PermissionGate';
import {
  IconBriefcase,
  IconDoor,
  IconDots,
  IconHistory,
  IconSitemap,
  IconTrash,
} from '../../icons';
import { ValidityBadge } from '../columns';
import { RecentEvents } from '../../journal/RecentEvents';
import { PersonaHistoryFeed } from '../history/PersonaHistoryFeed';
import { PersonaPhoto } from './PersonaPhoto';
import { PhotoDiscardDetails, PhotoVerdictBadge, PhotoVerdictDetails } from './PhotoVerdict';

const T = UI_MESSAGES.personaCard;

/**
 * Шапка профиля сотрудника (шаг 70): фото с его действиями, ФИО, где работает, статусы
 * и действия. Сами данные редактируются ниже, в блоке «Данные сотрудника».
 *
 *  - «События сотрудника» и «Удалить» — в меню «⋯»: его проходы и действия с
 *    карточкой одной лентой (ADR-0023) нужны не каждый раз и грузятся только
 *    в шторке, опасная кнопка не на виду. Без права на журнал пункта нет, без
 *    права удаления пункт неактивен.
 *  - История изменений (шаг 74) — по кнопке, в шторке: лента нужна редко,
 *    а запрос `/history` уходит только при открытии.
 */
export function PersonaHeader({ persona }: { persona: PersonaDetail }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canDelete = usePermission('personas.delete');
  // Журнал — своё право (шаг 105, ADR-0023): без него пункта в меню нет.
  const canViewEvents = usePermission('journal.view');
  const [deleting, setDeleting] = useState(false);
  const [historyOpened, setHistoryOpened] = useState(false);
  const [eventsOpened, setEventsOpened] = useState(false);

  // Тот же ключ, что у формы и фильтров списка: справочник уже, скорее всего, в кэше.
  const reference = useQuery({
    queryKey: queryKeys.personas.reference,
    queryFn: () => personasApi.reference(),
  });

  // Пока справочник грузится (или не загрузился) — хотя бы имя самого подразделения.
  const departmentPath = reference.data
    ? departmentPathNames(reference.data.departments, persona.department.id).join(' / ')
    : persona.department.name;

  const remove = useMutation({
    mutationFn: () => personasApi.remove(persona.id),
    onSuccess: async () => {
      notify.success(UI_MESSAGES.personas.deleted);
      setDeleting(false);
      // Сначала уходим со страницы, потом инвалидируем: иначе открытая карточка
      // успеет перечитаться и мигнуть «не найден или удалён».
      // ignoreBlocker: несохранённые правки удалённого сотрудника беречь незачем.
      await navigate({ to: '/personas', ignoreBlocker: true });
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
    },
  });

  const photo = persona.photo;
  // Отказ — помеченное фото или удалённое после явного отказа терминала: и то и другое надо заменить.
  const photoRejected = photo?.terminalCheck.verdict === 'rejected' || persona.photoDiscard !== null;

  return (
    <Card padding={0} className="rx-profile">
      <div className="rx-profile-main">
        <PersonaPhoto persona={persona} />

        <Stack gap={8} className="rx-profile-identity">
          <Title order={2} lineClamp={2}>
            {persona.fio}
          </Title>

          <Group gap="md" wrap="wrap" c="dimmed">
            <Group gap={6} wrap="nowrap">
              <IconBriefcase size={16} />
              <Text size="sm">{persona.position?.name ?? T.noPosition}</Text>
            </Group>
            <Tooltip label={departmentPath} multiline maw={420} openDelay={400}>
              <Group gap={6} wrap="nowrap" style={{ minWidth: 0, maxWidth: '100%' }}>
                <IconSitemap size={16} style={{ flex: 'none' }} />
                <Text size="sm" truncate>
                  {departmentPath}
                </Text>
              </Group>
            </Tooltip>
          </Group>

          <Group gap={6} wrap="wrap">
            <ValidityBadge range={persona} />
            {/* Только отказ: его надо заметить с порога, «подходит» видно по значку на фото. */}
            {photoRejected && (
              <PhotoVerdictBadge verdict="rejected" label={UI_MESSAGES.photoCheck.headerBadge} />
            )}
          </Group>

          {/* Что сказал терминал о фото; отказ — заметной плашкой под шапкой. */}
          {photo && photo.terminalCheck.verdict !== 'rejected' && <PhotoVerdictDetails check={photo.terminalCheck} />}
          <Text size="xs" c="dimmed">
            {T.meta(formatDateTime(persona.createdAt), formatDateTime(persona.updatedAt))}
          </Text>
        </Stack>

        <Group gap="xs" wrap="nowrap" className="rx-profile-actions">
          {/* Без права история скрыта целиком, как раньше раздел (а не неактивна). */}
          <PermissionGate permission="personas.history">
            <Button variant="default" leftSection={<IconHistory size={16} />} onClick={() => setHistoryOpened(true)}>
              {T.history}
            </Button>
          </PermissionGate>
          <Menu position="bottom-end" width={230}>
            <Menu.Target>
              <ActionIcon variant="default" size={36} aria-label={T.moreActions} title={T.moreActions}>
                <IconDots size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              {canViewEvents && (
                <>
                  <Menu.Item leftSection={<IconDoor size={16} />} onClick={() => setEventsOpened(true)}>
                    {UI_MESSAGES.journal.recentPersonaTitle}
                  </Menu.Item>
                  <Menu.Divider />
                </>
              )}
              <Menu.Item
                color="red"
                leftSection={<IconTrash size={16} />}
                disabled={!canDelete}
                onClick={() => setDeleting(true)}
              >
                {UI_MESSAGES.common.delete}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>
      </div>

      {photo?.terminalCheck.verdict === 'rejected' && (
        <div className="rx-profile-alert">
          <PhotoVerdictDetails check={photo.terminalCheck} />
        </div>
      )}
      {!photo && persona.photoDiscard && (
        <div className="rx-profile-alert">
          <PhotoDiscardDetails discard={persona.photoDiscard} />
        </div>
      )}

      <Drawer
        opened={eventsOpened}
        onClose={() => setEventsOpened(false)}
        title={UI_MESSAGES.journal.recentPersonaTitle}
        position="right"
        size="xl"
      >
        {/* События грузятся только в открытой шторке — профиль открывается без выборки журнала. */}
        {eventsOpened && <RecentEvents subject={{ personaId: persona.id }} bare />}
      </Drawer>

      <Drawer
        opened={historyOpened}
        onClose={() => setHistoryOpened(false)}
        title={UI_MESSAGES.personaHistory.title}
        position="right"
        size="md"
      >
        {/* Лента монтируется только в открытой шторке — запрос /history не уходит заранее. */}
        {historyOpened && <PersonaHistoryFeed personaId={persona.id} />}
      </Drawer>

      <ConfirmModal
        opened={deleting}
        title={UI_MESSAGES.personas.confirmDeleteTitle}
        message={UI_MESSAGES.personas.confirmDeleteMessage(persona.fio)}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
        onClose={() => setDeleting(false)}
      />
    </Card>
  );
}
