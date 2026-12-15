import { Injectable, Logger } from '@nestjs/common';
import { eventMovement } from '@reflex/shared';
import { PrismaService } from '../../../database/prisma.service';
import { zktecoEventKind } from '../driver/zkteco-event-kinds';
import {
  DeviceEventsRepository,
  type TerminalEventRow,
} from '../events/device-events.repository';
import { parsePushRecords } from './push-protocol';
import { ZktecoPushHub } from './zkteco-push-hub';

/**
 * Приём rtlog Push → журнал `events` (ADR-0053, ADR-0049).
 * Курсор ISAPI не используется: уникальность — (deviceId, occurredAt, serialNo=index).
 */
@Injectable()
export class ZktecoEvents {
  private readonly logger = new Logger(ZktecoEvents.name);

  constructor(
    private readonly hub: ZktecoPushHub,
    private readonly prisma: PrismaService,
    private readonly repository: DeviceEventsRepository,
  ) {}

  async ingestRtlog(sn: string, body: string): Promise<void> {
    const device = await this.hub.resolveDevice(sn);
    if (!device) return;
    await this.hub.handlePing(sn);

    const records = parsePushRecords(body);
    if (records.length === 0) return;

    const placement = await this.repository.findPlacement(this.prisma, device.id);
    const receivedAt = new Date();
    const rows: TerminalEventRow[] = [];

    for (const record of records) {
      const eventCode = Number(record.event ?? '');
      if (!Number.isFinite(eventCode)) continue;
      const verifyType = record.verifytype !== undefined ? Number(record.verifytype) : undefined;
      const kind = zktecoEventKind(eventCode, Number.isFinite(verifyType) ? verifyType : undefined);
      const occurredAt = parseDeviceTime(record.time) ?? receivedAt;
      const indexRaw = record.index ?? record.id;
      const serialNo = BigInt(Number.isFinite(Number(indexRaw)) ? Number(indexRaw) : rows.length + 1);
      const pin = (record.pin ?? '').trim();
      const cardNo = (record.cardno ?? '').trim();
      const movement = eventMovement(kind, placement);

      rows.push({
        deviceId: device.id,
        serialNo,
        deviceNameSnapshot: device.name,
        major: eventCode,
        minor: 0,
        kind,
        occurredAt,
        receivedAt,
        employeeNo: pin !== '' && pin !== '0' ? pin : null,
        cardNo: cardNo !== '' && cardNo !== '0' ? cardNo : null,
        fromTerritoryId: movement?.from ?? null,
        toTerritoryId: movement?.to ?? null,
      });
    }

    if (rows.length === 0) return;
    try {
      await this.repository.insertEvents(this.prisma, rows);
    } catch (error) {
      this.logger.error(
        `ZKTeco rtlog insert failed for device ${device.id}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

/** `2017-01-10 11:49:32` или слипшееся `2017-01-1011:49:32` из PDF. */
function parseDeviceTime(raw: string | undefined): Date | null {
  if (!raw) return null;
  const normalized = raw.trim().replace(/^(\d{4}-\d{2}-\d{2})(\d{2}:\d{2}:\d{2})$/, '$1 $2');
  const ms = Date.parse(normalized.replace(' ', 'T'));
  if (!Number.isFinite(ms)) return null;
  return new Date(ms);
}
