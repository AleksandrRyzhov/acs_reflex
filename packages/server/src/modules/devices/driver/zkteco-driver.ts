import { IsapiError } from '../isapi/isapi-errors';
import type { TerminalCardInfo } from '../payload/card-face';
import type { TerminalUser } from '../payload/user-info';
import type { TerminalPlanTemplate, TerminalWeekPlan } from '../payload/week-plan';
import type {
  AccessDeviceDriver,
  DeleteUsersOptions,
  DriverCallOptions,
  ListedTerminalUser,
  TerminalUserPage,
} from './access-device-driver';
import type { DriverLimits } from './driver-limits';
import { controlOpenDoor, controlReboot, dataDelete, dataUpdate } from '../zkteco/push-protocol';
import type { ZktecoPushHub } from '../zkteco/zkteco-push-hub';

/**
 * `AccessDeviceDriver` над ZKTeco Push (ADR-0053): команды в очередь hub,
 * терминал забирает на getrequest. Ошибки — `IsapiError` с теми же классами,
 * что сверка уже понимает (общие причины — шаг 269).
 */
export class ZktecoDriver implements AccessDeviceDriver {
  constructor(
    private readonly deviceId: string,
    private readonly hub: ZktecoPushHub,
    private readonly limits: DriverLimits | null,
  ) {}

  async writeWeekPlan(planNo: number, plan: TerminalWeekPlan, options?: DriverCallOptions): Promise<void> {
    // SpeedFace: интервал — (HHMM << 16) + HHMM, до трёх кусков в день (PDF §12.1, timezone).
    const fields: Record<string, number> = { TimezoneId: planNo };
    for (const day of ZK_DAYS) {
      const segments = plan.UserRightWeekPlanCfg.WeekPlanCfg.filter((segment) => segment.week === day.week && segment.enable)
        .sort((a, b) => a.id - b.id)
        .slice(0, 3);
      for (let index = 1; index <= 3; index += 1) {
        const segment = segments[index - 1];
        fields[`${day.field}Time${index}`] = segment
          ? zkPeriod(segment.TimeSegment.beginTime, segment.TimeSegment.endTime)
          : 0;
      }
    }
    for (const holiday of ['Hol1', 'Hol2', 'Hol3']) {
      for (let index = 1; index <= 3; index += 1) fields[`${holiday}Time${index}`] = 0;
    }
    await this.send(dataUpdate('timezone', fields), options);
  }

  async writePlanTemplate(_templateNo: number, _template: TerminalPlanTemplate, options?: DriverCallOptions): Promise<void> {
    void options;
  }

  async disableTemplate(_templateNo: number, options?: DriverCallOptions): Promise<void> {
    void options;
  }

  async setUpUser(user: TerminalUser, pin: string | null, options?: DriverCallOptions): Promise<void> {
    const info = user.userInfo;
    const group = info.RightPlan[0]?.planTemplateNo ?? '1';
    // SpeedFace acc (DeviceType=acc): таблица `user`. USERINFO даёт return -629.
    // StartTime/EndTime=0 — без срока (DateFmtFunOn=1, PDF §12.1.1).
    await this.send(
      dataUpdate('user', {
        Pin: info.employeeNo,
        Name: info.name,
        Password: pin ?? '',
        Group: group,
        StartTime: 0,
        EndTime: 0,
        Privilege: 0,
        CardNo: '',
      }),
      options,
    );
    // Без строки прав терминал знает человека, но отказывает «неверное время».
    await this.send(
      dataUpdate('userauthorize', {
        Pin: info.employeeNo,
        AuthorizeTimezoneId: group,
        AuthorizeDoorId: 1,
        DevID: 1,
      }),
      options,
    );
  }

  async deleteUsers(employeeNos: readonly string[], options?: DeleteUsersOptions): Promise<void> {
    const total = employeeNos.length;
    let done = 0;
    for (const pin of employeeNos) {
      await this.send(dataDelete('user', `Pin=${pin}`), options);
      done += 1;
      options?.onProgress?.({ done, total });
    }
  }

  async deleteAllUsers(options?: DriverCallOptions): Promise<void> {
    // `Pin=*` — очистить таблицу. -1: людей и так нет.
    let returnCode: number;
    try {
      returnCode = await this.hub.enqueue(this.deviceId, dataDelete('user', 'Pin=*'), options?.signal);
    } catch (error) {
      throw pushTransportError(error);
    }
    if (returnCode === -1) return;
    this.assertReturn(returnCode);
  }

  async deleteCards(employeeNo: string, options?: DriverCallOptions): Promise<void> {
    await this.sendOptional(dataDelete('mulcarduser', `Pin=${employeeNo}`), options);
  }

  async setUpCard(card: TerminalCardInfo, options?: DriverCallOptions): Promise<void> {
    const { employeeNo, cardNo } = card.CardInfo;
    await this.send(
      dataUpdate('mulcarduser', {
        Pin: employeeNo,
        CardNo: cardNo,
        LossCardFlag: 0,
        CardType: 0,
      }),
      options,
    );
  }

  async setUpFace(employeeNo: string, jpeg: Uint8Array, options?: DriverCallOptions): Promise<void> {
    if (this.limits === null) throw new Error('ZktecoDriver built without device limits cannot sync faces');
    const content = Buffer.from(jpeg).toString('base64');
    await this.send(
      dataUpdate('biophoto', {
        PIN: employeeNo,
        Type: 9,
        Size: content.length,
        Content: content,
        Format: 0,
        Url: '',
      }),
      options,
    );
  }

  async deleteFace(employeeNo: string, options?: DriverCallOptions): Promise<void> {
    await this.send(dataDelete('biophoto', `PIN=${employeeNo}`), options);
  }

  async listUsers(searchId: string, position: number, options?: DriverCallOptions): Promise<TerminalUserPage> {
    void searchId;
    // Полный QUERY+querydata — следующий шаг разведки; пустая страница не ломает
    // сверку «с нуля», принятие «оставить своих» на живом терминале уточнит разведка.
    if (position > 0) {
      return { users: [], totalMatches: 0, more: false };
    }
    void options;
    return { users: [] satisfies ListedTerminalUser[], totalMatches: 0, more: false };
  }

  async clearAll(options?: DriverCallOptions): Promise<void> {
    await this.deleteAllUsers(options);
  }

  async clearPlans(options?: DriverCallOptions): Promise<void> {
    void options;
  }

  async openTalk(_options?: DriverCallOptions): Promise<{ sessionId: string | null }> {
    throw notSupported('openTalk');
  }

  async closeTalk(_sessionId: string | null, _options?: DriverCallOptions): Promise<void> {
    throw notSupported('closeTalk');
  }

  /** Управление дверью / перезагрузка — для DeviceControl (когда подключим ветку). */
  async openDoor(seconds = 5, options?: DriverCallOptions): Promise<void> {
    await this.send(controlOpenDoor(1, seconds), options);
  }

  async reboot(options?: DriverCallOptions): Promise<void> {
    await this.send(controlReboot(), options);
  }

  private async send(body: string, options?: DriverCallOptions): Promise<void> {
    let returnCode: number;
    try {
      returnCode = await this.hub.enqueue(this.deviceId, body, options?.signal);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const timedOut = /timed out/i.test(message);
      throw new IsapiError({
        kind: timedOut ? 'timeout' : 'network',
        errorClass: 'transient',
        method: 'PUSH',
        path: '/iclock/getrequest',
        errorMsg: message,
      });
    }
    this.assertReturn(returnCode);
  }

  /** -1 «нет данных», -1004 «таблицы нет» — для необязательной очистки. */
  private async sendOptional(body: string, options?: DriverCallOptions): Promise<void> {
    let returnCode: number;
    try {
      returnCode = await this.hub.enqueue(this.deviceId, body, options?.signal);
    } catch (error) {
      throw pushTransportError(error);
    }
    if (returnCode === 0 || returnCode === 1 || returnCode === -1 || returnCode === -1004) return;
    this.assertReturn(returnCode);
  }

  private assertReturn(returnCode: number): void {
    if (returnCode === 0 || returnCode === 1) return;
    throw new IsapiError({
      kind: 'status',
      // -1002 — кривой синтаксис команды, это отказ, не «занято».
      errorClass: returnCode === -1002 || returnCode > 0 ? 'data' : 'transient',
      method: 'PUSH',
      path: '/iclock/devicecmd',
      errorCode: returnCode,
      subStatusCode: `zktecoReturn${returnCode}`,
    });
  }
}

function pushTransportError(error: unknown): IsapiError {
  const message = error instanceof Error ? error.message : String(error);
  const timedOut = /timed out/i.test(message);
  return new IsapiError({
    kind: timedOut ? 'timeout' : 'network',
    errorClass: 'transient',
    method: 'PUSH',
    path: '/iclock/getrequest',
    errorMsg: message,
  });
}

function notSupported(op: string): IsapiError {
  return new IsapiError({
    kind: 'status',
    errorClass: 'device',
    method: 'PUSH',
    path: '/iclock/getrequest',
    subStatusCode: 'notSupport',
    errorMsg: op,
  });
}

/** Воскресенье первым — так поля SunTime/MonTime… идут в протоколе. */
const ZK_DAYS = [
  { week: 'Sunday', field: 'Sun' },
  { week: 'Monday', field: 'Mon' },
  { week: 'Tuesday', field: 'Tue' },
  { week: 'Wednesday', field: 'Wed' },
  { week: 'Thursday', field: 'Thu' },
  { week: 'Friday', field: 'Fri' },
  { week: 'Saturday', field: 'Sat' },
] as const;

/** `08:30:00` → 830; `24:00:00` → 2359. Период: (начало << 16) + конец. */
function zkPeriod(begin: string, end: string): number {
  return (zkHhmm(begin) << 16) + zkHhmm(end);
}

function zkHhmm(time: string): number {
  const [hours, minutes] = time.split(':');
  let hour = Number(hours);
  let minute = Number(minutes);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return 0;
  if (hour >= 24) {
    hour = 23;
    minute = 59;
  }
  return hour * 100 + minute;
}
