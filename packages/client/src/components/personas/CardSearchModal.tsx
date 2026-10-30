import { Button, Group, Menu, Modal, Stack, TextInput, Tooltip } from '@mantine/core';
import { UI_MESSAGES, cardNumberSchema, type DeviceCaptureSource } from '@reflex/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { devicesApi } from '../../api/devices';
import { personasApi } from '../../api/personas';
import { queryKeys } from '../../lib/query-keys';
import { IconCreditCard } from '../icons';
import { CaptureStatus, retryLabel } from './identifiers/TerminalCapture';
import { useTerminalCapture } from './identifiers/use-terminal-capture';

const T = UI_MESSAGES.cardSearch;

/**
 * «Поиск по карте» над списком сотрудников: номер вводится руками или
 * считывается терминалом, найденный владелец открывается карточкой.
 * Содержимое монтируется только открытым — список терминалов запрашивается
 * при каждом открытии, а не держится в кэше с ушедшими со связи.
 */
export function CardSearchModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  return (
    <Modal opened={opened} onClose={onClose} title={T.title}>
      <CardSearchForm />
    </Modal>
  );
}

function CardSearchForm() {
  const navigate = useNavigate();
  const [number, setNumber] = useState('');
  // Красная строка под полем: «карты нет», ошибка формата или терминала.
  const [error, setError] = useState<string | null>(null);

  // Свежий список на каждое открытие: терминал мог уйти со связи за минуту.
  const sources = useQuery({
    queryKey: queryKeys.devices.captureSources,
    queryFn: devicesApi.captureSources,
    staleTime: 0,
  });
  const cardSources = (sources.data ?? []).filter((source: DeviceCaptureSource) => source.card);

  // Мутация, а не запрос: это действие по кнопке, а ответ «чья карта»
  // нельзя показывать из кэша — карту могли отозвать минуту назад.
  // Свой onError — ошибка показывается в окне, а не всплывающим уведомлением.
  const lookup = useMutation({
    mutationFn: (cardNo: string) => personasApi.byCard(cardNo),
    onSuccess: (owner) => {
      void navigate({ to: '/personas/$personaId', params: { personaId: owner.personaId } });
    },
    onError: (cause) => setError(cause.message),
  });

  const [readingFrom, setReadingFrom] = useState<DeviceCaptureSource | null>(null);
  // Отмена, отсчёт окна терминала и «через N с» — общие со снятием в карточке (шаг 219).
  const capture = useTerminalCapture((id, signal) => devicesApi.captureCard(id, signal), {
    onSuccess: ({ cardNo }) => {
      // Считанная карта ищется сразу — как если бы номер ввели и нажали «Найти».
      setNumber(cardNo);
      lookup.mutate(cardNo);
    },
  });

  function find() {
    // Формат проверяется до запроса: «abc» не стоит похода на сервер.
    const parsed = cardNumberSchema.safeParse(number);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? null);
      return;
    }
    setError(null);
    lookup.mutate(parsed.data);
  }

  function read(source: DeviceCaptureSource) {
    setError(null);
    setReadingFrom(source);
    capture.start(source.id);
  }

  const busy = lookup.isPending || capture.pending;
  const shownError = error ?? capture.failure?.message ?? null;

  return (
    <Stack gap="md">
      <TextInput
        data-autofocus
        label={T.numberLabel}
        placeholder={T.numberPlaceholder}
        inputMode="numeric"
        autoComplete="off"
        leftSection={<IconCreditCard size={16} />}
        value={number}
        disabled={capture.pending}
        onChange={(event) => {
          setNumber(event.currentTarget.value);
          setError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !busy) find();
        }}
        error={shownError}
      />

      {readingFrom && (
        // Ошибка считывания — под полем, как и остальные: здесь только ожидание.
        <CaptureStatus
          pending={capture.pending}
          elapsedMs={capture.elapsedMs}
          windowSeconds={readingFrom.windowSeconds.card}
          countdown={(seconds) => T.waiting(readingFrom.name, seconds)}
          failure={null}
        />
      )}

      <Group justify="flex-end" gap="sm">
        {capture.pending ? (
          <Button variant="default" onClick={capture.stop}>
            {UI_MESSAGES.terminalCapture.stop}
          </Button>
        ) : (
          <ReadFromDeviceButton
            sources={cardSources}
            loadingSources={sources.isPending}
            label={retryLabel(T.readFromDevice, capture.failure)}
            disabled={lookup.isPending || capture.failure?.retryInSeconds != null}
            onRead={read}
          />
        )}
        <Button onClick={find} loading={lookup.isPending} disabled={capture.pending}>
          {T.find}
        </Button>
      </Group>
    </Stack>
  );
}

interface ReadFromDeviceButtonProps {
  sources: DeviceCaptureSource[];
  loadingSources: boolean;
  /** «Считать с устройства» или «… (через N с)», пока терминал занят. */
  label: string;
  disabled: boolean;
  onRead: (source: DeviceCaptureSource) => void;
}

/**
 * Один терминал — считывает сразу, без лишнего выбора; несколько — меню
 * выбора терминала. Нет ни одного на связи — кнопка неактивна, а подсказка
 * объясняет почему.
 */
function ReadFromDeviceButton({ sources, loadingSources, label, disabled, onRead }: ReadFromDeviceButtonProps) {
  if (loadingSources || sources.length === 0) {
    return (
      <Tooltip label={T.noDevices} disabled={loadingSources} withArrow>
        {/* span: неактивная кнопка не получает событий мыши, и подсказка без обёртки не появится. */}
        <span>
          <Button variant="default" disabled loading={loadingSources}>
            {T.readFromDevice}
          </Button>
        </span>
      </Tooltip>
    );
  }

  if (sources.length === 1) {
    return (
      <Button variant="default" disabled={disabled} onClick={() => onRead(sources[0]!)}>
        {label}
      </Button>
    );
  }

  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <Button variant="default" disabled={disabled}>
          {label}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{T.pickDevice}</Menu.Label>
        {sources.map((source) => (
          <Menu.Item key={source.id} onClick={() => onRead(source)}>
            {source.name}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
