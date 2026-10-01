import { Inject, Injectable } from '@nestjs/common';
import { BackgroundWork } from '../../../common/lifecycle/background-work';
import { DeviceLane } from './device-lane';
import { DEVICE_LANE_AGING_STEP_MS } from './device-runtime.constants';

/**
 * The lanes of all devices, one per device id, created on first use.
 *
 * On demand rather than by the supervisor: the operator's probe (step 92)
 * needs the lane even when background work is off (tests,
 * DEVICE_WORKERS_ENABLED=false), and it must be the SAME lane the background
 * work uses — two lanes of one device would be two requests in flight.
 *
 * Every task of every lane runs through one BackgroundWork, so shutdown waits
 * for all of them with one deadline (DeviceSupervisor.onModuleDestroy).
 */
@Injectable()
export class DeviceLanes {
  private readonly lanes = new Map<string, DeviceLane>();
  private readonly work = new BackgroundWork();

  constructor(@Inject(DEVICE_LANE_AGING_STEP_MS) private readonly agingStepMs: number) {}

  /** The device's lane. After shutdown began — a closed one, refusing every task. */
  laneOf(deviceId: string): DeviceLane {
    let lane = this.lanes.get(deviceId);
    if (!lane) {
      lane = new DeviceLane(deviceId, {
        agingStepMs: this.agingStepMs,
        runner: (task) => this.work.run(task),
      });
      if (this.work.isStopped) lane.close();
      else this.lanes.set(deviceId, lane);
    }
    return lane;
  }

  /** Tasks waiting in the device's lane; 0 — no lane (diagnostics, step 125: asking must not make one). */
  queuedOf(deviceId: string): number {
    return this.lanes.get(deviceId)?.queued ?? 0;
  }

  /** Ids of the devices that have a lane — for the supervisor and tests. */
  deviceIds(): string[] {
    return [...this.lanes.keys()];
  }

  /**
   * Drops the idle lanes of devices outside `deviceIds` (removed, disabled or
   * unconfigured). A busy lane stays until its work is done: the operator's
   * probe of a device configured a moment after the supervisor read the list
   * must not be cut off. Dropping an idle lane loses nothing — the next
   * `laneOf` makes a new one.
   */
  retainOnly(deviceIds: ReadonlySet<string>): void {
    for (const [id, lane] of this.lanes) {
      if (deviceIds.has(id) || !lane.idle) continue;
      lane.close();
      this.lanes.delete(id);
    }
  }

  /**
   * Closes every lane (in-flight requests get the abort, queued tasks are
   * rejected) and waits for the started tasks, at most `deadlineMs`.
   * Returns `false` when some task outlived the deadline.
   */
  async shutdown(deadlineMs: number): Promise<boolean> {
    // Refuse new tasks first: a task finishing now must not start the next
    // queued one between the lanes' close() calls.
    const drained = this.work.stop({ deadlineMs });
    for (const lane of this.lanes.values()) lane.close();
    this.lanes.clear();
    return drained;
  }
}
