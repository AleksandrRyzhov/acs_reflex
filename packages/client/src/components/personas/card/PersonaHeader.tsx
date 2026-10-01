import {
  ActionIcon,
  Avatar,
  Button,
  Card,
  Drawer,
  Group,
  Image,
  Menu,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { UI_MESSAGES, departmentPathNames, type PersonaDetail } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { personasApi } from '../../../api/personas';
import { usePermission } from '../../../hooks/usePermission';
import { formatDateOnly, formatDateTime } from '../../../lib/format';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { ConfirmModal } from '../../common/ConfirmModal';
import { GatedButton } from '../../common/GatedButton';
import { PermissionGate } from '../../PermissionGate';
import {
  IconBriefcase,
  IconCalendar,
  IconDots,
  IconHistory,
  IconIdBadge,
  IconPencil,
  IconPhone,
  IconShieldCheck,
  IconSitemap,
  IconTrash,
} from '../../icons';
import { ValidityBadge } from '../columns';
import { PersonaHistoryFeed } from '../history/PersonaHistoryFeed';
import { PersonaFormDrawer } from '../PersonaFormDrawer';
import { PhotoVerdictBadge, PhotoVerdictCorner } from './PhotoVerdict';

const PHOTO_SIZE = 112;
const T = UI_MESSAGES.personaCard;

/**
 * Шапка карточки сотрудника (шаг 70): фото, ФИО, где работает, статусы,
 * полоса ключевых фактов и действия.
 *
 *  - «Изменить» — главное действие; «Удалить» — в меню «⋯», чтобы опасная
 *    кнопка не стояла рядом с частой. Без прав кнопка остаётся на месте
 *    неактивной (GatedButton, сценарий приёмки №4), пункт меню — неактивным.
 *  - История изменений (шаг 74) — по кнопке, в шторке: лента нужна редко,
 *    а запрос `/history` уходит только при открытии.
 *  - Факты — в ячейках одной высоты с обрезкой длинного текста: длина
 *    значения не двигает раскладку.
 */
export function PersonaHeader({ persona }: { persona: PersonaDetail }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canDelete = usePermission('personas.delete');
  const [viewingPhoto, setViewingPhoto] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [historyOpened, setHistoryOpened] = useState(false);

  // Тот же ключ, что у формы и фильтров списка: справочник уже, скорее всего, в кэше.
  const reference = useQuery({
    queryKey: queryKeys.personas.reference,
    queryFn: () => personasApi.reference(),
  });

  // Пока справочник грузится (или не загрузился) — хотя бы имя самого подразделения.
  const departmentPath = reference.data
    ? departmentPathNames(reference.data.departments, persona.department.id).join(' / ')
    : persona.department.name;

  const from = persona.validFrom !== null ? formatDateOnly(persona.validFrom) : null;
  const until = persona.validUntil !== null ? formatDateOnly(persona.validUntil) : null;

  const remove = useMutation({
    mutationFn: () => personasApi.remove(persona.id),
    onSuccess: async () => {
      notify.success(UI_MESSAGES.personas.deleted);
      setDeleting(false);
      // Сначала уходим со страницы, потом инвалидируем: иначе открытая карточка
      // успеет перечитаться и мигнуть «не найден или удалён».
      await navigate({ to: '/personas' });
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
    },
  });

  const photo = persona.photo;

  return (
    <Card padding={0} className="rx-profile">
      <div className="rx-profile-main">
        {photo ? (
          // Подошло ли фото терминалу — значком в углу; подробности — в блоке «Фото».
          <PhotoVerdictCorner verdict={photo.terminalCheck.verdict} size={24}>
            <UnstyledButton onClick={() => setViewingPhoto(true)} aria-label={T.openPhoto} className="rx-profile-photo">
              <Image
                src={photo.thumbUrl}
                alt={UI_MESSAGES.personaIdentifiers.photoAlt(persona.fio)}
                w={PHOTO_SIZE}
                h={PHOTO_SIZE}
                fit="cover"
                radius="lg"
              />
            </UnstyledButton>
          </PhotoVerdictCorner>
        ) : (
          <Avatar name={persona.fio} color="initials" size={PHOTO_SIZE} radius="lg" className="rx-profile-photo" />
        )}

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
            {photo?.terminalCheck.verdict === 'rejected' && (
              <PhotoVerdictBadge verdict="rejected" label={UI_MESSAGES.photoCheck.headerBadge} />
            )}
          </Group>
        </Stack>

        <Group gap="xs" wrap="nowrap" className="rx-profile-actions">
          {/* Без права история скрыта целиком, как раньше раздел (а не неактивна). */}
          <PermissionGate permission="personas.history">
            <Button variant="default" leftSection={<IconHistory size={16} />} onClick={() => setHistoryOpened(true)}>
              {T.history}
            </Button>
          </PermissionGate>
          <GatedButton
            permission="personas.update"
            leftSection={<IconPencil size={16} />}
            onClick={() => setEditing(true)}
          >
            {UI_MESSAGES.common.edit}
          </GatedButton>
          <Menu position="bottom-end" width={200}>
            <Menu.Target>
              <ActionIcon variant="default" size={36} aria-label={T.moreActions} title={T.moreActions}>
                <IconDots size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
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

      <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }} spacing={0} className="rx-profile-facts">
        <Fact icon={<IconIdBadge size={16} />} label={T.personnelNumber}>
          {persona.personnelNumber ?? UI_MESSAGES.common.emptyValue}
        </Fact>
        <Fact icon={<IconShieldCheck size={16} />} label={T.accessGroup}>
          {persona.accessGroup.name}
        </Fact>
        <Fact icon={<IconCalendar size={16} />} label={T.validity}>
          {UI_MESSAGES.personas.validityRange(from, until)}
        </Fact>
        <Fact icon={<IconPhone size={16} />} label={T.phone}>
          {persona.phone ?? UI_MESSAGES.common.emptyValue}
        </Fact>
      </SimpleGrid>

      <Text size="xs" c="dimmed" className="rx-profile-meta">
        {T.meta(formatDateTime(persona.createdAt), formatDateTime(persona.updatedAt))}
      </Text>

      <Modal opened={viewingPhoto && photo !== null} onClose={() => setViewingPhoto(false)} size="auto" title={persona.fio}>
        {photo && (
          <Image
            src={photo.url}
            alt={UI_MESSAGES.personaIdentifiers.photoAlt(persona.fio)}
            maw="80vw"
            mah="80vh"
            fit="contain"
            radius="md"
          />
        )}
      </Modal>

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

      <PersonaFormDrawer
        // key пересоздаёт форму при каждом открытии: initialValues useForm
        // захватываются один раз и иначе не подхватят изменения, пришедшие по SSE.
        key={editing ? 'open' : 'closed'}
        opened={editing}
        persona={persona}
        onClose={() => setEditing(false)}
      />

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

/** Ячейка полосы фактов: подпись сверху, значение в одну строку с обрезкой и подсказкой. */
function Fact({ icon, label, children }: { icon: ReactNode; label: string; children: string }) {
  return (
    <div className="rx-profile-fact">
      <Group gap={6} wrap="nowrap" c="dimmed">
        {icon}
        <Text size="xs" fw={500}>
          {label}
        </Text>
      </Group>
      <Tooltip label={children} openDelay={500} multiline maw={360}>
        <Text size="sm" fw={500} truncate mt={4}>
          {children}
        </Text>
      </Tooltip>
    </div>
  );
}
