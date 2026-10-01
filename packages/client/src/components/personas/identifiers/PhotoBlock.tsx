import { Avatar, FileButton, Group, Image, Modal, Stack, Text, UnstyledButton } from '@mantine/core';
import {
  PHOTO_ACCEPTED_TYPES,
  PHOTO_MAX_BYTES,
  UI_MESSAGES,
  formatErrorMessage,
  type PersonaDetail,
} from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { personasApi } from '../../../api/personas';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { ConfirmModal } from '../../common/ConfirmModal';
import { GatedButton } from '../../common/GatedButton';
import { SectionCard } from '../../common/SectionCard';
import { IconCamera } from '../../icons';
import { PhotoVerdictBadge, PhotoVerdictDetails } from '../card/PhotoVerdict';
import { CaptureFaceModal } from './TerminalCapture';

const T = UI_MESSAGES.personaIdentifiers;
const PREVIEW_SIZE = 96;
const BYTES_IN_MB = 1024 * 1024;

/**
 * Проверка файла до отправки — те же лимиты, что на сервере (shared), и тот же
 * текст ошибки: formatErrorMessage с кодом, который вернул бы сервер. Файл
 * больше 5 МБ не уходит в сеть вовсе. Содержимое (сигнатуру, пиксели) проверяет
 * только сервер: на клиенте для этого пришлось бы декодировать картинку.
 */
function validatePhoto(file: File): string | null {
  if (!(PHOTO_ACCEPTED_TYPES as readonly string[]).includes(file.type)) {
    return formatErrorMessage('photo.unsupportedType');
  }
  if (file.size > PHOTO_MAX_BYTES) {
    return formatErrorMessage('photo.tooLarge', { maxMb: PHOTO_MAX_BYTES / BYTES_IN_MB });
  }
  return null;
}

/** Фото сотрудника (шаг 69): превью или инициалы, загрузка, замена, удаление, просмотр; снятие терминалом (шаг 124). */
export function PhotoBlock({ persona }: { persona: PersonaDetail }) {
  const queryClient = useQueryClient();
  const resetFileRef = useRef<() => void>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const photo = persona.photo;

  const upload = useMutation({
    mutationFn: (file: File) => personasApi.uploadPhoto(persona.id, file),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      notify.success(T.photoUploaded);
    },
  });

  const remove = useMutation({
    mutationFn: () => personasApi.removePhoto(persona.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      notify.success(T.photoDeleted);
      setDeleting(false);
    },
  });

  function handleFile(file: File | null) {
    // Сброс — чтобы повторный выбор того же файла снова вызвал onChange.
    resetFileRef.current?.();
    if (!file) return;
    const error = validatePhoto(file);
    setLocalError(error);
    if (!error) upload.mutate(file);
  }

  return (
    <SectionCard
      title={T.photoTitle}
      icon={<IconCamera size={16} />}
      aside={photo && <PhotoVerdictBadge verdict={photo.terminalCheck.verdict} />}
    >
      <Group align="flex-start" wrap="nowrap">
        {photo ? (
          <UnstyledButton onClick={() => setViewing(true)}>
            <Image
              src={photo.thumbUrl}
              alt={T.photoAlt(persona.fio)}
              w={PREVIEW_SIZE}
              h={PREVIEW_SIZE}
              fit="cover"
              radius="md"
            />
          </UnstyledButton>
        ) : (
          <Avatar name={persona.fio} color="initials" size={PREVIEW_SIZE} radius="md" />
        )}

        <Stack gap="xs">
          <FileButton resetRef={resetFileRef} accept={PHOTO_ACCEPTED_TYPES.join(',')} onChange={handleFile}>
            {(props) => (
              <GatedButton
                permission="personas.update"
                size="xs"
                // Терминал фото не принял — замена и есть главное действие карточки.
                variant={photo?.terminalCheck.verdict === 'rejected' ? 'filled' : 'default'}
                loading={upload.isPending}
                {...props}
              >
                {photo ? T.photoReplace : T.photoUpload}
              </GatedButton>
            )}
          </FileButton>
          <GatedButton permission="personas.update" variant="default" size="xs" onClick={() => setCapturing(true)}>
            {UI_MESSAGES.terminalCapture.faceAction}
          </GatedButton>
          {photo && (
            <GatedButton permission="personas.update" variant="subtle" color="red" size="xs" onClick={() => setDeleting(true)}>
              {T.photoDelete}
            </GatedButton>
          )}
        </Stack>
      </Group>
      {localError && (
        <Text c="red" size="sm">
          {localError}
        </Text>
      )}
      {photo && <PhotoVerdictDetails check={photo.terminalCheck} />}

      <Modal opened={viewing && photo !== null} onClose={() => setViewing(false)} size="auto" title={persona.fio}>
        {photo && <Image src={photo.url} alt={T.photoAlt(persona.fio)} maw="80vw" mah="80vh" fit="contain" />}
      </Modal>

      <CaptureFaceModal persona={persona} opened={capturing} onClose={() => setCapturing(false)} />

      <ConfirmModal
        opened={deleting}
        title={T.confirmDeletePhotoTitle}
        message={T.confirmDeletePhotoMessage}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
        onClose={() => setDeleting(false)}
      />
    </SectionCard>
  );
}
