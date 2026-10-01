import { Injectable } from '@nestjs/common';
import { AppException, type DeviceCaptureSource, type UnknownCard } from '@reflex/shared';
import { PrismaService } from '../../../database/prisma.service';
import { PersonaCardsRepository } from '../../personas/cards/persona-cards.repository';
import { addressOf, connectionGap, DeviceClients } from '../connection/device-clients';
import { DeviceConnections } from '../connection/device-connections';
import { toDeviceException } from '../connection/device-errors';
import { DevicesRepository, type RuntimeDevice } from '../devices.repository';
import { AccessEventsRepository } from '../events/access-events.repository';
import type { IsapiClient } from '../isapi/isapi-client';
import { IsapiError } from '../isapi/isapi-errors';
import { DeviceLanes } from '../runtime/device-lanes';
import { assertReachable } from '../settings/device-reachable';
import { DeviceCaptures } from './device-captures';
import {
  CAPTURE_CARD_PATH,
  CAPTURE_FACE_PATH,
  captureFaceBody,
  capturedCardOf,
  capturedFaceOf,
} from './terminal-capture';

/**
 * «Recent» unknown cards: a day back. The operator asks right after someone
 * presented the card at a terminal; a day covers "they tried it this morning"
 * and keeps the scan within one or two partitions' recent index range.
 */
const UNKNOWN_CARDS_WINDOW_MS = 24 * 60 * 60_000;
/** Cards shown — a short list to pick from, not a report. */
const UNKNOWN_CARDS_SHOWN = 10;
/**
 * Rows read to find them: one card presented again and again is many rows.
 * Past this many refusals a day the oldest cards fall off the list — fine
 * for a "recent" list.
 */
const UNKNOWN_CARDS_SCANNED = 200;

type CaptureKind = 'face' | 'card';

/**
 * Face and card capture by a terminal (step 124; stage2 plan, «Снятие фото и
 * карты терминалом»).
 *
 * Nothing is stored here: the face goes back to the browser, which saves it
 * with the existing `PUT /personas/:id/photo` (all the photo checks of stage 1
 * apply), and the card number goes into the existing «Выдать карту» form.
 * So no journal entry either — the photo upload and the card assignment
 * write theirs, and a capture nobody saved changed nothing.
 *
 * `personas.update`, not a device right: the one who edits the employee
 * captures (plan, «Права»). The terminal must be reachable now, as for the
 * door (assertReachable) — not necessarily adopted: a capture sends nobody's
 * data to it.
 *
 * The capture holds the device's main lane slot for up to its timeout (the
 * terminal holds the request until a face or a card shows up — ADR-0011,
 * п. 21). The door keeps its reserved slot (step 120); revocations and the
 * rest wait. The sync does not start rounds meanwhile (DeviceCaptures).
 */
@Injectable()
export class DeviceCaptureService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: DevicesRepository,
    private readonly accessEvents: AccessEventsRepository,
    private readonly cards: PersonaCardsRepository,
    private readonly lanes: DeviceLanes,
    private readonly clients: DeviceClients,
    private readonly connections: DeviceConnections,
    private readonly captures: DeviceCaptures,
  ) {}

  /** Terminals that can capture now, by name (the card's device picker). */
  async sources(): Promise<DeviceCaptureSource[]> {
    const devices = await this.repository.findRuntimeDevices(this.prisma);
    return devices
      .filter((device) => this.available(device))
      .map((device) => ({
        id: device.id,
        name: device.name,
        face: device.capabilities?.supportsCaptureFace === true,
        card: device.capabilities?.supportsCaptureCard === true,
      }))
      .filter((source) => source.face || source.card)
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }

  /** The JPEG of the face in front of the terminal's camera. */
  face(deviceId: string): Promise<Uint8Array> {
    return this.capture(deviceId, 'face', async (client, signal) =>
      capturedFaceOf(
        await client.request({
          method: 'POST',
          path: CAPTURE_FACE_PATH,
          body: captureFaceBody(),
          contentType: 'application/xml',
          timeout: 'captureFace',
          signal,
        }),
      ),
    );
  }

  /** The number of the card presented to the terminal, as the terminal gives it. */
  card(deviceId: string): Promise<string> {
    return this.capture(deviceId, 'card', async (client, signal) =>
      capturedCardOf(await client.request({ method: 'GET', path: CAPTURE_CARD_PATH, timeout: 'captureCard', signal })),
    );
  }

  /**
   * Cards refused as unknown lately, newest first, one row per card; cards
   * already assigned to someone are left out — they are not "unknown" any
   * more, and assigning one would only get `persona.cardTaken`.
   */
  async unknownCards(now: Date = new Date()): Promise<UnknownCard[]> {
    const rows = await this.accessEvents.findRecentUnknownCards(this.prisma, {
      occurredSince: new Date(now.getTime() - UNKNOWN_CARDS_WINDOW_MS),
      limit: UNKNOWN_CARDS_SCANNED,
    });
    const newest = new Map<string, UnknownCard>();
    for (const row of rows) {
      if (row.cardNo === null || newest.has(row.cardNo)) continue;
      newest.set(row.cardNo, {
        cardNo: row.cardNo,
        deviceId: row.deviceId,
        deviceName: row.deviceNameSnapshot,
        occurredAt: row.occurredAt.toISOString(),
      });
    }
    const taken = await this.cards.findTakenNumbers(this.prisma, [...newest.keys()]);
    return [...newest.values()].filter((card) => !taken.has(card.cardNo)).slice(0, UNKNOWN_CARDS_SHOWN);
  }

  private async capture<T>(
    deviceId: string,
    kind: CaptureKind,
    call: (client: IsapiClient, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const device = await this.repository.findRuntimeDevice(this.prisma, deviceId);
    assertReachable(device, this.connections);
    const params = { name: device.name, deviceId: device.id };
    if (!supports(device, kind)) throw new AppException('device.notSupported', params);

    // Before the lane: from here on no round starts on the device, also while
    // the capture waits for its turn behind the request in flight.
    const end = this.captures.begin(device.id);
    if (end === null) throw new AppException('device.captureInProgress', params);
    try {
      // Built before the task: a password under another key fails here, not in the lane.
      const client = this.clients.clientOf(device);
      // `settings`: the operator waits, as for the probe and the identity read
      // of the adoption. Not `door` — that would take the door's reserved slot
      // for the whole capture.
      return await this.lanes.laneOf(device.id).run('settings', ({ signal }) => call(client, signal));
    } catch (error) {
      if (!(error instanceof IsapiError)) throw error;
      if (error.kind === 'authFailed') await this.connections.recordAuthFailure(device);
      if (isCaptureTimeout(error, kind)) throw new AppException('device.captureTimeout', params, { cause: error });
      throw toDeviceException(error, { id: device.id, name: device.name, address: addressOf(device) });
    } finally {
      end();
    }
  }

  /** What assertReachable checks, as a filter: the picker offers only what a capture would accept. */
  private available(device: RuntimeDevice): boolean {
    return (
      device.enabled &&
      connectionGap(device) === null &&
      device.authFailedAt === null &&
      device.adoptionState !== 'replaced' &&
      this.connections.onlineSince(device.id) !== null
    );
  }
}

/**
 * From capabilities only (CLAUDE.md, «Устройства», п. 5); unknown is "no" —
 * the terminal is not tried on a guess (п. 10).
 */
function supports(device: RuntimeDevice, kind: CaptureKind): boolean {
  return kind === 'face' ? device.capabilities?.supportsCaptureFace === true : device.capabilities?.supportsCaptureCard === true;
}

/**
 * Nobody came: the face window ran out on the terminal (400 `captureTimeout`,
 * recon В16) or no card was presented before our timeout. A card capture
 * has no answer of its own for that — the upper bound of the terminal's wait
 * was not measured (ADR-0011, п. 21) — so our timeout is the only sign; for a
 * face it would mean the terminal itself did not answer, and stays
 * `device.timeout`.
 */
function isCaptureTimeout(error: IsapiError, kind: CaptureKind): boolean {
  if (error.kind === 'status' && error.subStatusCode === 'captureTimeout') return true;
  return kind === 'card' && error.kind === 'timeout';
}

