import { Alert, Button, Group, Image, Loader, Modal, Select, Stack, Text } from '@mantine/core';
import { UI_MESSAGES, type DeviceCaptureSource, type PersonaDetail } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { devicesApi } from '../../../api/devices';
import { personasApi } from '../../../api/personas';
import { formatDateTime } from '../../../lib/format';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';

const T = UI_MESSAGES.terminalCapture;
const PREVIEW_WIDTH = 240;

type CaptureKind = 'face' | 'card';

/**
 * Выбор терминала для снятия (шаг 124): только те, что на связи и умеют нужное.
 * Единственный — выбран сразу: в маленьком офисе терминал один.
 */
function useCaptureTerminal(kind: CaptureKind) {
  const sources = useQuery({ queryKey: queryKeys.devices.captureSources, queryFn: devicesApi.captureSources });
  const options = useMemo(
    () => (sources.data ?? []).filter((source: DeviceCaptureSource) => source[kind]),
    [sources.data, kind],
  );
  const [picked, setPicked] = useState<string | null>(null);
  // Выбранный терминал пропал из списка (ушёл со связи) — выбор сбрасывается.
  const deviceId = options.some((source) => source.id === picked) ? picked : (options[0]?.id ?? null);

  const select =
    sources.isPending ? (
      <Loader size="sm" />
    ) : options.length === 0 ? (
      <Alert color="orange" variant="light">
        {T.noTerminals}
      </Alert>
    ) : (
      <Select
        label={T.terminal}
        placeholder={T.terminalPlaceholder}
        data={options.map((source) => ({ value: source.id, label: source.name }))}
        value={deviceId}
        onChange={setPicked}
        allowDeselect={false}
      />
    );
  return { deviceId, select };
}

/** Кнопка-модалка «Снять терминалом» в блоке фото. Содержимое монтируется только открытым. */
export function CaptureFaceModal({ persona, opened, onClose }: { persona: PersonaDetail; opened: boolean; onClose: () => void }) {
  return (
    <Modal opened={opened} onClose={onClose} title={T.faceTitle}>
      <CaptureFaceForm persona={persona} onDone={onClose} />
    </Modal>
  );
}

/**
 * Снимок приходит в браузер и живёт только здесь: сервер его не хранит. Сохраняется
 * обычной загрузкой фото — с теми же проверками и той же историей, что у файла.
 */
function CaptureFaceForm({ persona, onDone }: { persona: PersonaDetail; onDone: () => void }) {
  const queryClient = useQueryClient();
  const { deviceId, select } = useCaptureTerminal('face');

  const capture = useMutation({ mutationFn: (id: string) => devicesApi.captureFace(id) });
  const picture = capture.data ?? null;
  const previewUrl = useMemo(() => (picture ? URL.createObjectURL(picture) : null), [picture]);
  useEffect(() => () => (previewUrl ? URL.revokeObjectURL(previewUrl) : undefined), [previewUrl]);

  const save = useMutation({
    mutationFn: (jpeg: Blob) =>
      personasApi.uploadPhoto(persona.id, new File([jpeg], 'terminal.jpg', { type: 'image/jpeg' })),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      notify.success(UI_MESSAGES.personaIdentifiers.photoUploaded);
      onDone();
    },
  });

  return (
    <Stack gap="md">
      {select}
      <Text size="sm" c="dimmed">
        {capture.isPending ? T.faceWaiting : T.faceHint}
      </Text>
      {previewUrl && (
        <Image src={previewUrl} alt={T.facePreviewAlt} w={PREVIEW_WIDTH} radius="md" mx="auto" />
      )}
      <Group justify="flex-end">
        <Button variant="default" onClick={onDone}>
          {UI_MESSAGES.common.cancel}
        </Button>
        {/* Одна filled-кнопка: до снимка — «Снять», после — «Сохранить фото». */}
        <Button
          variant={picture ? 'default' : 'filled'}
          disabled={deviceId === null || save.isPending}
          loading={capture.isPending}
          onClick={() => deviceId && capture.mutate(deviceId)}
        >
          {picture ? T.faceAgain : T.faceStart}
        </Button>
        {picture && (
          <Button loading={save.isPending} disabled={capture.isPending} onClick={() => save.mutate(picture)}>
            {T.faceSave}
          </Button>
        )}
      </Group>
    </Stack>
  );
}

/**
 * «Считать терминалом» у карт: номер не выдаётся сам — он подставляется в поле
 * «Номер карты», а выдаёт оператор обычной кнопкой (там же проверка формата и
 * занятости). Запасной путь — недавние незнакомые терминалам карты.
 */
export function CaptureCardModal({
  opened,
  onClose,
  onPick,
}: {
  opened: boolean;
  onClose: () => void;
  onPick: (cardNo: string) => void;
}) {
  return (
    <Modal opened={opened} onClose={onClose} title={T.cardTitle}>
      <CaptureCardForm
        onCancel={onClose}
        onPick={(cardNo) => {
          onPick(cardNo);
          onClose();
        }}
      />
    </Modal>
  );
}

function CaptureCardForm({ onCancel, onPick }: { onCancel: () => void; onPick: (cardNo: string) => void }) {
  const { deviceId, select } = useCaptureTerminal('card');
  const unknown = useQuery({ queryKey: queryKeys.unknownCards, queryFn: devicesApi.unknownCards, staleTime: 0 });

  const capture = useMutation({
    mutationFn: (id: string) => devicesApi.captureCard(id),
    onSuccess: ({ cardNo }) => {
      notify.success(T.cardRead(cardNo));
      onPick(cardNo);
    },
  });

  return (
    <Stack gap="md">
      {select}
      <Text size="sm" c="dimmed">
        {capture.isPending ? T.cardWaiting : T.cardHint}
      </Text>
      <Group justify="flex-end">
        <Button variant="default" onClick={onCancel}>
          {UI_MESSAGES.common.cancel}
        </Button>
        <Button disabled={deviceId === null} loading={capture.isPending} onClick={() => deviceId && capture.mutate(deviceId)}>
          {T.cardStart}
        </Button>
      </Group>

      <Stack gap="xs">
        <Text fw={600} size="sm">
          {T.unknownCardsTitle}
        </Text>
        <Text size="xs" c="dimmed">
          {T.unknownCardsHint}
        </Text>
        {unknown.isPending ? (
          <Loader size="sm" />
        ) : (unknown.data ?? []).length === 0 ? (
          // Как пустые списки в блоках идентификаторов (AssignableList): строка, не EmptyBlock.
          <Text size="sm" c="dimmed">
            {T.unknownCardsEmpty}
          </Text>
        ) : (
          <div className="rx-id-list">
            {unknown.data!.map((card) => (
              <div key={card.cardNo} className="rx-id-row">
                {/* Сжимается текст (обрезка с многоточием), а не кнопка: на 390 px строка устройства и времени длинная. */}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <Text size="sm" fw={600} ff="monospace" truncate>
                    {card.cardNo}
                  </Text>
                  <Text c="dimmed" size="xs" truncate>
                    {T.unknownCardSeen(card.deviceName, formatDateTime(card.occurredAt))}
                  </Text>
                </div>
                <Button variant="subtle" size="compact-sm" style={{ flexShrink: 0 }} onClick={() => onPick(card.cardNo)}>
                  {T.unknownCardPick}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Stack>
    </Stack>
  );
}
