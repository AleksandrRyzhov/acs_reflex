import { Avatar, Badge, Group, Image, Modal, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { UI_MESSAGES, departmentPathNames, type PersonaDetail } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { personasApi } from '../../../api/personas';
import { formatDateOnly } from '../../../lib/format';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { ConfirmModal } from '../../common/ConfirmModal';
import { GatedButton } from '../../common/GatedButton';
import { ValidityBadge } from '../columns';
import { PersonaFormDrawer } from '../PersonaFormDrawer';
import { PhotoVerdictBadge, PhotoVerdictCorner } from './PhotoVerdict';

const PHOTO_SIZE = 96;

/**
 * Шапка карточки сотрудника (шаг 70): фото, ФИО, где работает, какой доступ,
 * и действия «Изменить» / «Удалить». Без прав кнопки остаются на месте
 * неактивными (GatedButton) — сценарий приёмки №4.
 */
export function PersonaHeader({ persona }: { persona: PersonaDetail }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [viewingPhoto, setViewingPhoto] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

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
    <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
      <Group align="flex-start" wrap="nowrap" gap="md">
        {photo ? (
          // Подошло ли фото терминалу — значком в углу; подробности — в блоке «Фото».
          <PhotoVerdictCorner verdict={photo.terminalCheck.verdict}>
            <UnstyledButton onClick={() => setViewingPhoto(true)}>
              <Image
                src={photo.thumbUrl}
                alt={UI_MESSAGES.personaIdentifiers.photoAlt(persona.fio)}
                w={PHOTO_SIZE}
                h={PHOTO_SIZE}
                fit="cover"
                radius="sm"
              />
            </UnstyledButton>
          </PhotoVerdictCorner>
        ) : (
          <Avatar name={persona.fio} color="initials" size={PHOTO_SIZE} radius="sm" />
        )}

        <Stack gap={4}>
          <Title order={2}>{persona.fio}</Title>
          <Text c="dimmed">{departmentPath}</Text>
          <Text>{persona.position?.name ?? UI_MESSAGES.personaCard.noPosition}</Text>
          <Group gap="xs">
            <Badge variant="light">{persona.accessGroup.name}</Badge>
            {persona.personnelNumber !== null && (
              <Text size="sm">{UI_MESSAGES.personaCard.personnelNumber(persona.personnelNumber)}</Text>
            )}
          </Group>
          <Group gap="xs">
            <Text size="sm">{UI_MESSAGES.personas.validityRange(from, until)}</Text>
            <ValidityBadge range={persona} />
            {/* Только отказ: его надо заметить с порога, «подходит» видно по значку на фото. */}
            {photo?.terminalCheck.verdict === 'rejected' && (
              <PhotoVerdictBadge verdict="rejected" label={UI_MESSAGES.photoCheck.headerBadge} />
            )}
          </Group>
        </Stack>
      </Group>

      <Group gap="sm">
        <GatedButton permission="personas.update" variant="default" onClick={() => setEditing(true)}>
          {UI_MESSAGES.common.edit}
        </GatedButton>
        <GatedButton permission="personas.delete" color="red" variant="light" onClick={() => setDeleting(true)}>
          {UI_MESSAGES.common.delete}
        </GatedButton>
      </Group>

      <Modal opened={viewingPhoto && photo !== null} onClose={() => setViewingPhoto(false)} size="auto" title={persona.fio}>
        {photo && (
          <Image
            src={photo.url}
            alt={UI_MESSAGES.personaIdentifiers.photoAlt(persona.fio)}
            maw="80vw"
            mah="80vh"
            fit="contain"
          />
        )}
      </Modal>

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
    </Group>
  );
}
