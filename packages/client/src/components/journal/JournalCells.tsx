import { Anchor, Badge, Box, Group, Image, Stack, Text, UnstyledButton } from '@mantine/core';
import { UI_MESSAGES, type EventSeverity, type JournalEntry, type PassageOutcome } from '@reflex/shared';
import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useNearViewport, usePageVisible } from '../../hooks/useNearViewport';
import { formatDateTime } from '../../lib/format';
import { IconAlertTriangle, IconCamera, IconCheck, IconFaceId, IconUser, IconX } from '../icons';
import { MovementBadge, recordedMovement } from '../territories/MovementBadge';

const T = UI_MESSAGES.journal;

/** `undefined` — цвет текста по умолчанию: обычное событие не выделяется. Без номера оттенка — свой у каждой темы. */
const SEVERITY_COLORS: Record<EventSeverity, string | undefined> = {
  info: undefined,
  warning: 'orange',
  alarm: 'red',
};

const SEVERITY_LABELS: Record<EventSeverity, string | null> = {
  info: null,
  warning: T.severityWarning,
  alarm: T.severityAlarm,
};

/**
 * Ссылки на карточки — только тому, кто может их открыть: `journal.view` не
 * включает ни `personas.view`, ни `devices.view`, и без них ссылка вела бы
 * на «Недостаточно прав». Имя остаётся текстом.
 */
export interface JournalLinks {
  personas: boolean;
  devices: boolean;
}

/** Время события; неправдоподобные часы терминала — второй строкой (шаг 99). */
export function TimeCell({ entry }: { entry: JournalEntry }) {
  return (
    <>
      <Text size="sm">{formatDateTime(entry.occurredAt)}</Text>
      {entry.kind === 'access' && entry.deviceReportedAt && (
        <Text size="xs" c="dimmed">
          {T.deviceReportedAt(formatDateTime(entry.deviceReportedAt))}
        </Text>
      )}
    </>
  );
}

/**
 * Что случилось: название — цветом и значком важности (не только цветом,
 * DESIGN.md), ниже — итог прохода и направление «Снаружи → Офис» (отказ —
 * серым: это направление попытки), описание записи аудита или подробности.
 * Текст, а не Badge: бейдж обрезает длинные названия каталога многоточием.
 */
export function EventCell({ entry }: { entry: JournalEntry }) {
  const label = SEVERITY_LABELS[entry.severity];
  const details = entry.kind === 'audit' ? entry.summary : accessDetails(entry);
  return (
    <Stack gap={2}>
      <Group gap={6} wrap="nowrap" align="flex-start">
        {label && (
          <Text span c={SEVERITY_COLORS[entry.severity]} lh={0} mt={2} aria-label={label} title={label}>
            <IconAlertTriangle size={16} />
          </Text>
        )}
        <Text
          size="sm"
          c={SEVERITY_COLORS[entry.severity]}
          fw={entry.severity === 'info' ? undefined : 600}
          title={entry.kind === 'access' ? entry.code : undefined}
        >
          {entry.title}
        </Text>
      </Group>
      {entry.kind === 'access' && (entry.passageOutcome !== null || entry.movement !== null) && (
        // Итог прохода и направление — одной строкой на месте второй, а не стопкой: строка не растёт.
        <Group gap={6} wrap="wrap">
          {entry.passageOutcome !== null && <PassageOutcomeLine outcome={entry.passageOutcome} />}
          {entry.movement !== null && (
            <MovementBadge
              movement={recordedMovement(entry.movement)}
              size="sm"
              wrap
              color={entry.category === 'denied' ? 'gray' : undefined}
            />
          )}
        </Group>
      )}
      {details && (
        <Text size="xs" c="dimmed" lineClamp={2}>
          {details}
        </Text>
      )}
    </Stack>
  );
}

/**
 * Доступ разрешён — ещё не проход: прошёл ли человек, говорит датчик двери
 * (ADR-0024). Второй строкой под «Доступ по лицу», значком и словами — не
 * только цветом (DESIGN.md).
 */
function PassageOutcomeLine({ outcome }: { outcome: PassageOutcome }) {
  const confirmed = outcome === 'confirmed';
  return (
    <Group gap={4} wrap="nowrap" c={confirmed ? 'green' : 'orange'}>
      {confirmed ? <IconCheck size={14} /> : <IconX size={14} />}
      <Text size="xs" fw={500} c="inherit">
        {confirmed ? T.passageConfirmed : T.passageAbandoned}
      </Text>
    </Group>
  );
}

/** Карта — только когда предъявили её (сервер не отдаёт номер у доступа по лицу или пин-коду). */
function accessDetails(entry: Extract<JournalEntry, { kind: 'access' }>): string | null {
  const parts: string[] = [];
  if (entry.cardNo) parts.push(T.card(entry.cardNo));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * О ком событие. Сотрудник — ссылкой на карточку (удалённый — тоже: карточка
 * покажет, что он в корзине), подразделение — второй строкой. Нет в системе —
 * имя или номер с терминала.
 */
export function PersonaCell({
  entry,
  link,
  withDepartment = true,
  empty = UI_MESSAGES.common.emptyValue,
}: {
  entry: JournalEntry;
  link: boolean;
  withDepartment?: boolean;
  /** Что показать без сотрудника: в таблице — прочерк, в карточке узкого экрана — ничего. */
  empty?: ReactNode;
}) {
  const department = withDepartment && entry.departmentName && (
    <Text size="xs" c="dimmed">
      {entry.departmentName}
    </Text>
  );

  if (entry.personaId !== null && entry.personaName !== null) {
    const personaId = entry.personaId;
    return (
      <>
        <Group gap={6} wrap="nowrap">
          {link ? (
            <Anchor
              size="sm"
              // renderRoot, а не component={Link}: полиморфный component теряет типы params маршрута.
              renderRoot={(props) => <Link {...props} to="/personas/$personaId" params={{ personaId }} />}
            >
              {entry.personaName}
            </Anchor>
          ) : (
            <Text size="sm">{entry.personaName}</Text>
          )}
          {entry.personaDeleted && (
            <Badge size="xs" color="gray">
              {T.personaDeleted}
            </Badge>
          )}
        </Group>
        {department}
      </>
    );
  }

  const stranger =
    entry.kind === 'access' ? (entry.deviceUserName ?? (entry.employeeNo ? T.employeeNo(entry.employeeNo) : null)) : null;
  if (stranger === null) return department || empty;

  return (
    <Text size="sm">
      {stranger}{' '}
      <Text span size="xs" c="dimmed">
        ({T.unknownPerson})
      </Text>
    </Text>
  );
}

/**
 * Где и кем: устройство (ссылкой, если оно есть и его можно открыть) и
 * оператор записи аудита. Запись без оператора — «Система».
 */
export function SourceCell({ entry, link }: { entry: JournalEntry; link: boolean }) {
  const deviceId = entry.deviceId;
  const device = deviceId !== null && entry.deviceName !== null && (
    <Group gap={6} wrap="nowrap">
      <Text span c="dimmed" lh={0}>
        <IconFaceId size={14} />
      </Text>
      {link && !entry.deviceDeleted ? (
        <Anchor size="sm" renderRoot={(props) => <Link {...props} to="/devices/$deviceId" params={{ deviceId }} />}>
          {entry.deviceName}
        </Anchor>
      ) : (
        <Text size="sm">{entry.deviceName}</Text>
      )}
      {entry.deviceDeleted && (
        <Badge size="xs" color="gray">
          {T.deviceDeleted}
        </Badge>
      )}
    </Group>
  );

  if (entry.kind === 'access') return device;

  const operator = entry.actorName ?? entry.actorLogin;
  return (
    <Stack gap={2}>
      {device}
      {operator ? (
        <Group gap={6} wrap="nowrap">
          <Text span c="dimmed" lh={0}>
            <IconUser size={14} />
          </Text>
          <Text size="sm">{operator}</Text>
        </Group>
      ) : (
        !device && (
          <Text size="sm" c="dimmed">
            {T.systemActor}
          </Text>
        )
      )}
    </Stack>
  );
}

/**
 * Миниатюра кадра прохода или снимка звонящего у пропущенного вызова домофона
 * (шаг 217); щелчок открывает кадр целиком. Картинка в DOM
 * только пока строка рядом с экраном и вкладка открыта: строки далеко за
 * экраном (лента — сотни строк) не держат в памяти раскодированные кадры, а
 * уход со страницы или из вкладки снимает недогруженные запросы. Возврат к
 * строке — из кэша браузера: адрес кадра неизменен (`immutable`).
 */
export function PhotoCell({ entry, onPhoto }: { entry: JournalEntry; onPhoto: (entry: JournalEntry) => void }) {
  const [ref, near] = useNearViewport<HTMLButtonElement>();
  const pageVisible = usePageVisible();
  const [loaded, setLoaded] = useState(false);

  if (entry.photoUrl) {
    // Загруженный кадр не снимается из-за свёрнутой вкладки: он уже в памяти.
    const mounted = near && (pageVisible || loaded);
    return (
      <UnstyledButton ref={ref} className="rx-thumb" onClick={() => onPhoto(entry)} aria-label={T.photoTitle} title={T.photoTitle}>
        {mounted && (
          <Image
            src={entry.photoUrl}
            alt=""
            w="100%"
            h="100%"
            fit="cover"
            decoding="async"
            data-loaded={loaded || undefined}
            onLoad={() => setLoaded(true)}
          />
        )}
      </UnstyledButton>
    );
  }
  if (entry.kind === 'access' && entry.photoExpired) {
    return (
      <Box className="rx-thumb" data-empty title={T.photoExpired} aria-label={T.photoExpired}>
        <IconCamera size={16} />
      </Box>
    );
  }
  return null;
}
