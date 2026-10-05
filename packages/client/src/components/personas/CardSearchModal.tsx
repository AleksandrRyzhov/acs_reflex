import { Button, Group, Loader, Menu, Modal, Stack, Text, TextInput, Tooltip } from '@mantine/core';
import { UI_MESSAGES, cardNumberSchema, type DeviceCaptureSource } from '@reflex/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { devicesApi } from '../../api/devices';
import { personasApi } from '../../api/personas';
import { queryKeys } from '../../lib/query-keys';
import { IconCreditCard } from '../icons';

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
  const capture = useMutation({
    mutationFn: (source: DeviceCaptureSource) => devicesApi.captureCard(source.id),
    onSuccess: ({ cardNo }) => {
      // Считанная карта ищется сразу — как если бы номер ввели и нажали «Найти».
      setNumber(cardNo);
      lookup.mutate(cardNo);
    },
    onError: (cause) => setError(cause.message),
    onSettled: () => setReadingFrom(null),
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
    capture.mutate(source);
  }

  const busy = lookup.isPending || capture.isPending;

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
        disabled={capture.isPending}
        onChange={(event) => {
          setNumber(event.currentTarget.value);
          setError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !busy) find();
        }}
        error={error}
      />

      {readingFrom && (
        <Group gap="xs" wrap="nowrap">
          <Loader size="xs" />
          <Text size="sm" c="dimmed">
            {T.waiting(readingFrom.name)}
          </Text>
        </Group>
      )}

      <Group justify="flex-end" gap="sm">
        <ReadFromDeviceButton
          sources={cardSources}
          loadingSources={sources.isPending}
          reading={capture.isPending}
          disabled={lookup.isPending}
          onRead={read}
        />
        <Button onClick={find} loading={lookup.isPending} disabled={capture.isPending}>
          {T.find}
        </Button>
      </Group>
    </Stack>
  );
}

interface ReadFromDeviceButtonProps {
  sources: DeviceCaptureSource[];
  loadingSources: boolean;
  reading: boolean;
  disabled: boolean;
  onRead: (source: DeviceCaptureSource) => void;
}

/**
 * Один терминал — считывает сразу, без лишнего выбора; несколько — меню
 * выбора терминала. Нет ни одного на связи — кнопка неактивна, а подсказка
 * объясняет почему.
 */
function ReadFromDeviceButton({ sources, loadingSources, reading, disabled, onRead }: ReadFromDeviceButtonProps) {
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
      <Button variant="default" loading={reading} disabled={disabled} onClick={() => onRead(sources[0]!)}>
        {T.readFromDevice}
      </Button>
    );
  }

  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <Button variant="default" loading={reading} disabled={disabled}>
          {T.readFromDevice}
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
