/**
 * Карта «имя доменного события → payload».
 *
 * Отдельная от каталога аудита (`shared/src/events/catalog.ts`, шаг 34):
 * тот описывает неизменяемую историю в таблице `events`, а этот —
 * реакции внутри приложения в памяти процесса (см. common/events/README
 * в шаге 37 и docs/modules/journal-sse.md, «Три механизма событий»).
 * Совпадение части имён (`user.permissionsChanged`) не случайно — событие
 * одно и то же по смыслу, но идёт по двум разным каналам с разной судьбой:
 * аудит переживает перезапуск, доменное — нет.
 *
 * Добавлять сюда только события, у которых уже есть подписчик
 * (см. запрет «событий на будущее» в шаге 37).
 */
import type { EventKind } from '@reflex/shared';
import type { AuditCommittedEntry } from './audit-committed';

/**
 * A terminal row as DeviceEvents has just committed it into `events` (step
 * 164): what the notification rules look at — no names, ids only.
 */
export interface CommittedTerminalRow {
  readonly occurredAt: Date;
  readonly serialNo: bigint;
  /** What happened (ADR-0049): the vendor code stays in the driver and the raw columns. */
  readonly kind: EventKind;
  readonly personaId: string | null;
  /** The person's department at the time of the passage (ADR-0015, п. 8). */
  readonly departmentId: string | null;
  readonly fromTerritoryId: number | null;
  readonly toTerritoryId: number | null;
  readonly cardNo: string | null;
  /** The name the terminal gave someone we do not know. */
  readonly deviceUserName: string | null;
  readonly receivedAt: Date;
  /** Where the photo of the row is looked for (`passagePhotoKeyOfRow`, PassagePhotoStorage). */
  readonly photoKey: { readonly deviceId: string; readonly serialNo: bigint; readonly deviceTime: Date };
}

/** A door-sensor outcome PassageConfirmations has just committed (ADR-0024); the key is the access row's. */
export interface DecidedPassage {
  readonly deviceId: string;
  readonly occurredAt: Date;
  readonly serialNo: bigint;
  readonly outcome: 'confirmed' | 'abandoned';
}

interface IntercomCallStateBase {
  readonly callId: string;
  readonly deviceId: string;
  readonly deviceName: string;
  /** `null` — у «Центра» номер не назначен. */
  readonly numberId: string | null;
  readonly numberValue: string;
  readonly numberName: string;
  readonly at: Date;
}

/**
 * Состояние вызова домофона (step 180). «Отклонён» — не отдельное состояние:
 * станция не отказывает (ADR-0042), все отклонили — это `missed`.
 */
export type IntercomCallStateChanged =
  | (IntercomCallStateBase & {
      readonly state: 'ringing';
      /** The frame taken for this call (step 217); never a second shot. */
      readonly snapshot: Promise<Uint8Array | null> | null;
    })
  | (IntercomCallStateBase & { readonly state: 'answered'; readonly byName: string })
  | (IntercomCallStateBase & {
      readonly state: 'missed';
      readonly missedCallId: string;
      /** Start of the call: the key of the snapshot file together with the id. */
      readonly occurredAt: Date;
      readonly ringSeconds: number;
      readonly hasSnapshot: boolean;
    })
  | (IntercomCallStateBase & { readonly state: 'ended' });

export interface DomainEventMap {
  'user.permissionsChanged': { userId: string };
  'user.deactivated': { userId: string; sessionTokenHashes: readonly string[] };
  'user.deleted': { userId: string; sessionTokenHashes: readonly string[] };
  /**
   * Everything AuditWriter wrote in one committed transaction (step 109,
   * ADR-0020). Emitted only by withDomainEvents, never by a service.
   * Subscribers: the device sync trigger (SyncTrigger); IntercomMediaHub
   * closes a device's video on its disable, delete or connection change (step 175).
   */
  'audit.committed': { entries: readonly AuditCommittedEntry[] };
  /** Terminal rows DeviceEvents has just committed (step 164). Subscriber: NotificationRouter. */
  'journal.committed': { deviceId: string; rows: readonly CommittedTerminalRow[] };
  /** Door-sensor outcomes PassageConfirmations has just committed. Subscriber: NotificationRouter. */
  'passage.decided': { outcomes: readonly DecidedPassage[] };
  /**
   * «Все двери» (step 168): the command has been sent to every door — each
   * accepted one is journaled as `device.doorControlled` on its own. Emitted
   * by DeviceControlService.doorAll. Subscriber: SystemNotifications.
   */
  'doors.allCommanded': {
    command: 'holdOpen' | 'holdClosed' | 'normal';
    actorUserId: string;
    accepted: number;
    failed: number;
    at: Date;
  };
  /**
   * A device came online or left it (step 168) — transitions only, not every
   * liveness check. Emitted by DeviceConnections next to the transient
   * `device.statusChanged`. Subscriber: SystemNotifications.
   */
  'device.connectionChanged': { deviceId: string; online: boolean; at: Date };
  /** A call changed state (step 180). Emitted by IntercomCalls. Subscriber: IntercomNotifications. */
  'intercom.callStateChanged': IntercomCallStateChanged;
}

export type DomainEventName = keyof DomainEventMap;
