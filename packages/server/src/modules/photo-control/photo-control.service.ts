import { Injectable } from '@nestjs/common';
import {
  AppException,
  EVENT_KINDS,
  eventKindTitle,
  personaFullName,
  storedEventKind,
  type PhotoControlDevice,
  type PhotoControlDoorAlarm,
  type PhotoControlLatest,
  type PhotoControlPassage,
} from '@reflex/shared';
import { PrismaService } from '../../database/prisma.service';
import { DepartmentsRepository } from '../departments/departments.repository';
import { DeviceConnections } from '../devices/connection/device-connections';
import { DevicesRepository } from '../devices/devices.repository';
import { PassagePhotoStorage, passagePhotoKeyOfRow, type PassagePhotoKey } from '../devices/events/passage-photo-storage';
import { JournalRepository } from '../journal/journal.repository';
import { doorAlarmsWindow } from '../journal/journal.service';
import { PersonasRepository } from '../personas/personas.repository';
import { TerritoriesRepository } from '../territories/territories.repository';
import { movementTerritoryIds, toTerritoryMovement } from '../territories/territory-movement';
import { PhotoControlRepository } from './photo-control.repository';

/**
 * Photo control: per device, its latest passage with the frame the
 * terminal took and the persona's photo from the database. Read only.
 *
 * Built per device, not for all windows at once: the SSE signal names the
 * device (`photoControl.passage`), and the client rereads one window.
 */
@Injectable()
export class PhotoControlService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: PhotoControlRepository,
    private readonly devices: DevicesRepository,
    private readonly connections: DeviceConnections,
    private readonly personas: PersonasRepository,
    private readonly departments: DepartmentsRepository,
    private readonly photos: PassagePhotoStorage,
    private readonly territories: TerritoriesRepository,
    private readonly journal: JournalRepository,
  ) {}

  /**
   * Fresh door alarms (step 198, ADR-0036) — the red frame of a door's
   * window. The journal's window of freshness, but no people and no journal
   * row: `photoControl.view` is enough, a guard may lack `journal.view`.
   */
  async doorAlarms(): Promise<PhotoControlDoorAlarm[]> {
    const rows = await this.journal.findRecentDoorAlarms(this.prisma, doorAlarmsWindow(Date.now()));
    return rows.flatMap((row) =>
      row.deviceId !== null
        ? [
            {
              key: row.id.toString(),
              deviceId: row.deviceId,
              // Only door alarms are selected: never an unknown kind, no vendor code needed.
              title: eventKindTitle(storedEventKind(row.kind), null),
              occurredAt: row.occurredAt.toISOString(),
            },
          ]
        : [],
    );
  }

  /** Every device, sorted by name — the picker of windows. */
  async listDevices(): Promise<PhotoControlDevice[]> {
    const [devices, statuses] = await Promise.all([this.devices.findAll(this.prisma), this.connections.statuses()]);
    const states = new Map(statuses.map((status) => [status.deviceId, status.state]));
    return devices
      .map((device) => ({
        id: device.id,
        name: device.name,
        enabled: device.enabled,
        passagePhotos: device.passagePhotos,
        state: states.get(device.id) ?? 'connecting',
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }

  /**
   * The newest passage or refusal of a device, however old; how long to show
   * it is the window's setting. No history — only the last one. What the
   * row does not keep is resolved here: the name (a deleted persona too — the
   * passage happened), the department, the database photo of a persona not
   * deleted, and the frame if its file is there.
   */
  async latestPassage(deviceId: string): Promise<PhotoControlLatest> {
    const names = await this.devices.findNamesByIds(this.prisma, [deviceId]);
    if (!names.has(deviceId)) throw new AppException('common.notFound');

    const row = await this.repository.findLatestPassage(this.prisma, deviceId);
    if (row === null) return { passage: null };
    const now = Date.now();

    const personaIds = row.personaId === null ? [] : [row.personaId];
    const [personas, personaPhotos, departments, frame, territories] = await Promise.all([
      this.personas.findNamesByIdsIncludingDeleted(this.prisma, personaIds),
      this.personas.findActivePhotoShasByIds(this.prisma, personaIds),
      this.departments.findNamesByIds(this.prisma, row.departmentId === null ? [] : [row.departmentId]),
      this.photos.find(passagePhotoKeyOfRow(row)),
      this.territories.findNamesByIdsIncludingDeleted(this.prisma, movementTerritoryIds([row])),
    ]);

    const kind = storedEventKind(row.kind);
    const definition = EVENT_KINDS[kind];
    const persona = row.personaId === null ? undefined : personas.get(row.personaId);
    const sha = row.personaId === null ? undefined : personaPhotos.get(row.personaId);
    return {
      passage: {
        id: row.id.toString(),
        occurredAt: row.occurredAt.toISOString(),
        // Passages and refusals only: never an unknown kind, no vendor code needed.
        title: eventKindTitle(kind, null),
        // The repository selects these two categories only.
        category: definition.category as PhotoControlPassage['category'],
        severity: definition.severity,
        personaId: row.personaId,
        personaName: persona ? personaFullName(persona) : row.personaNameSnapshot,
        personaDeleted: persona?.deleted ?? false,
        departmentName: (row.departmentId === null ? undefined : departments.get(row.departmentId)) ?? row.departmentNameSnapshot,
        deviceUserName: row.deviceUserName,
        employeeNo: row.employeeNo,
        cardNo: row.cardNo,
        verifyMode: row.verifyMode,
        photoUrl: frame ? passageFrameUrl(passagePhotoKeyOfRow(row)) : null,
        personaPhotoUrl: row.personaId !== null && sha ? personaPhotoUrl(row.personaId, sha) : null,
        movement: toTerritoryMovement(row, territories),
        receivedAgoMs: Math.max(0, now - row.receivedAt.getTime()),
      },
    };
  }
}

/** The frame route of PhotoControlController. */
function passageFrameUrl(key: PassagePhotoKey): string {
  return `/api/photo-control/frames/${key.deviceId}/${key.serialNo}/${Math.floor(key.deviceTime.getTime() / 1000)}`;
}

/** The persona photo route of PhotoControlController; `v` — a new photo is a new URL for the browser's cache. */
function personaPhotoUrl(personaId: string, sha: string): string {
  return `/api/photo-control/personas/${personaId}/photo?v=${sha}`;
}
