import { Injectable } from '@nestjs/common';
import { formatErrorMessage, type DeviceNetworkChangeState, type DeviceNetworkChangeStatus, type ErrorCode } from '@reflex/shared';
import { TransientEventsPublisher } from '../../sse/transient-events.publisher';

type Change = {
  state: DeviceNetworkChangeState;
  oldHost: string;
  newHost: string;
  startedAt: number;
  finishedAt: number | null;
  error: { code: ErrorCode; params: Record<string, string> } | null;
};

/**
 * The last IP address change of each device (step 123) — in memory, as the
 * connection state and the clock (DeviceClocks): the device status shows it,
 * a restart forgets it. Kept apart from DeviceNetworkService so that
 * DeviceConnections can read it without depending on the service that uses
 * DeviceConnections.
 *
 * Every change of state is a transient `device.statusChanged` (step 95): the
 * page re-reads the status and shows the move as it goes, without polling.
 */
@Injectable()
export class DeviceNetworkChanges {
  private readonly changes = new Map<string, Change>();

  constructor(private readonly transientEvents: TransientEventsPublisher) {}

  /** A change of this device is between `applying` and its outcome. */
  isRunning(deviceId: string): boolean {
    const change = this.changes.get(deviceId);
    return change !== undefined && change.finishedAt === null;
  }

  start(deviceId: string, oldHost: string, newHost: string): void {
    this.changes.set(deviceId, { state: 'applying', oldHost, newHost, startedAt: Date.now(), finishedAt: null, error: null });
    this.publish(deviceId);
  }

  advance(deviceId: string, state: 'checkingNew' | 'checkingOld'): void {
    const change = this.changes.get(deviceId);
    if (!change) return;
    change.state = state;
    this.publish(deviceId);
  }

  finish(deviceId: string, error: { code: ErrorCode; params: Record<string, string> } | null): void {
    const change = this.changes.get(deviceId);
    if (!change) return;
    change.state = error === null ? 'done' : 'failed';
    change.error = error;
    change.finishedAt = Date.now();
    this.publish(deviceId);
  }

  /** The terminal refused before anything changed: the operator got the error in the response. */
  forget(deviceId: string): void {
    if (this.changes.delete(deviceId)) this.publish(deviceId);
  }

  statusOf(deviceId: string): DeviceNetworkChangeStatus | null {
    const change = this.changes.get(deviceId);
    if (!change) return null;
    return {
      state: change.state,
      oldHost: change.oldHost,
      newHost: change.newHost,
      startedAt: new Date(change.startedAt).toISOString(),
      finishedAt: change.finishedAt === null ? null : new Date(change.finishedAt).toISOString(),
      error: change.error === null ? null : { code: change.error.code, message: formatErrorMessage(change.error.code, change.error.params) },
    };
  }

  private publish(deviceId: string): void {
    this.transientEvents.publish({ type: 'device.statusChanged', deviceId });
  }
}
