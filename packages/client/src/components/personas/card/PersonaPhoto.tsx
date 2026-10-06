import { Avatar, Image, Loader, Menu, Modal, UnstyledButton } from '@mantine/core';
import {
  PHOTO_ACCEPTED_TYPES,
  PHOTO_MAX_BYTES,
  UI_MESSAGES,
  formatErrorMessage,
  type PersonaDetail,
} from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type DragEvent, useRef, useState } from 'react';
import { personasApi } from '../../../api/personas';
import { usePermission } from '../../../hooks/usePermission';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { ConfirmModal } from '../../common/ConfirmModal';
import { IconCamera, IconFaceId, IconPencil, IconTrash, IconUser } from '../../icons';
import { CaptureFaceModal } from '../identifiers/TerminalCapture';
import { PhotoVerdictCorner } from './PhotoVerdict';

const T = UI_MESSAGES.personaIdentifiers;
const PHOTO_SIZE = 112;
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

/**
 * Фото сотрудника в шапке профиля — единственное место, где оно показано
 * (шаги 69, 124). Клик по фото открывает меню: посмотреть, загрузить файл,
 * снять терминалом, удалить. Файл можно и просто перетащить на фото.
 * Без права изменения клик только открывает фото крупно.
 */
export function PersonaPhoto({ persona }: { persona: PersonaDetail }) {
  const queryClient = useQueryClient();
  const canEdit = usePermission('personas.update');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [viewing, setViewing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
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
    if (!file) return;
    const error = validatePhoto(file);
    if (error) notify.error(new Error(error));
    else upload.mutate(file);
  }

  const dropHandlers = canEdit
    ? {
        onDragOver: (event: DragEvent) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          setDragOver(true);
        },
        onDragLeave: () => setDragOver(false),
        onDrop: (event: DragEvent) => {
          event.preventDefault();
          setDragOver(false);
          handleFile(event.dataTransfer.files[0] ?? null);
        },
      }
    : {};

  const picture = photo ? (
    <Image
      src={photo.thumbUrl}
      alt={T.photoAlt(persona.fio)}
      w={PHOTO_SIZE}
      h={PHOTO_SIZE}
      fit="cover"
      radius="lg"
    />
  ) : (
    <Avatar name={persona.fio} color="initials" size={PHOTO_SIZE} radius="lg" />
  );

  const face = (
    <div className="rx-photo" data-drag-over={dragOver || undefined} {...dropHandlers}>
      {picture}
      {canEdit && (
        <span className="rx-photo-overlay" aria-hidden>
          {upload.isPending ? <Loader size="sm" color="white" /> : <IconCamera size={22} />}
        </span>
      )}
    </div>
  );

  return (
    <div>
      {/* Подошло ли фото терминалу — значком в углу; подробности — под ФИО. */}
      <PhotoVerdictCorner
        verdict={photo?.terminalCheck.verdict ?? (persona.photoDiscard ? 'rejected' : null)}
        removed={!photo && persona.photoDiscard !== null}
        size={24}
      >
        {canEdit ? (
          <Menu position="bottom-start" width={250} withinPortal>
            <Menu.Target>
              <UnstyledButton aria-label={T.photoActions} className="rx-profile-photo">
                {face}
              </UnstyledButton>
            </Menu.Target>
            <Menu.Dropdown>
              {photo && (
                <Menu.Item leftSection={<IconUser size={16} />} onClick={() => setViewing(true)}>
                  {UI_MESSAGES.personaCard.openPhoto}
                </Menu.Item>
              )}
              <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => fileInputRef.current?.click()}>
                {photo ? T.photoReplace : T.photoUpload}
              </Menu.Item>
              <Menu.Item leftSection={<IconFaceId size={16} />} onClick={() => setCapturing(true)}>
                {UI_MESSAGES.terminalCapture.faceAction}
              </Menu.Item>
              {photo && (
                <>
                  <Menu.Divider />
                  <Menu.Item color="red" leftSection={<IconTrash size={16} />} onClick={() => setDeleting(true)}>
                    {T.photoDelete}
                  </Menu.Item>
                </>
              )}
              <Menu.Label>{T.photoDropHint}</Menu.Label>
            </Menu.Dropdown>
          </Menu>
        ) : photo ? (
          <UnstyledButton
            onClick={() => setViewing(true)}
            aria-label={UI_MESSAGES.personaCard.openPhoto}
            className="rx-profile-photo"
          >
            {face}
          </UnstyledButton>
        ) : (
          <div className="rx-profile-photo">{face}</div>
        )}
      </PhotoVerdictCorner>

      {/* Вне меню: меню закрывается по клику и убрало бы input до выбора файла. */}
      <input
        ref={fileInputRef}
        type="file"
        hidden
        accept={PHOTO_ACCEPTED_TYPES.join(',')}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const file = event.currentTarget.files?.[0] ?? null;
          // Сброс — чтобы повторный выбор того же файла снова вызвал onChange.
          event.currentTarget.value = '';
          handleFile(file);
        }}
      />

      <Modal opened={viewing && photo !== null} onClose={() => setViewing(false)} size="auto" title={persona.fio}>
        {photo && (
          <Image src={photo.url} alt={T.photoAlt(persona.fio)} maw="80vw" mah="80vh" fit="contain" radius="md" />
        )}
      </Modal>

      {/* Модалка снятия монтируется только открытой: список терминалов не запрашивается заранее. */}
      {capturing && <CaptureFaceModal persona={persona} opened onClose={() => setCapturing(false)} />}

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
    </div>
  );
}
