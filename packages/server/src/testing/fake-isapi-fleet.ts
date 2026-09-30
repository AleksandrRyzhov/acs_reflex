import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from './fake-isapi-device';

/**
 * Fake terminals in a process of their own (step 119, load runs).
 *
 * In the test's process the fakes would be measured as the server: each keeps
 * the faces written to it and a journal of every request body — tens of MB for
 * 1500 people on 5 terminals — and answers on the same event loop. Here they
 * cost the server nothing, and «память процесса» is the server's.
 *
 * The test drives the fleet over a small control HTTP API on 127.0.0.1; the
 * process prints one JSON line with the ports and waits.
 */

/**
 * How long the fake answers, when slow (`setSlow(true)`). Not measured on the
 * live terminal — recon timed only refusals (`write.log.md`: a face 64–243 ms);
 * taken from the stage2 plan's estimate of the first upload («≈ 30–40 мин на
 * 5000 человек без фото и ≈ 1,5 ч с фото»): a person with one card ≈ 0.4 s, with
 * a face ≈ 1 s. The live terminal's figures are step 129's.
 */
export const SLOW_TERMINAL_MS: ReadonlyArray<readonly [method: string, path: string | RegExp, ms: number]> = [
  ['PUT', '/ISAPI/AccessControl/UserInfo/SetUp', 300],
  ['PUT', '/ISAPI/AccessControl/CardInfo/SetUp', 100],
  ['PUT', '/ISAPI/AccessControl/CardInfo/Delete', 100],
  ['PUT', '/ISAPI/Intelligent/FDLib/FDSetUp', 600],
  ['PUT', '/ISAPI/Intelligent/FDLib/FDSearch/Delete', 150],
  // Recon: DeleteProcess `success` after 2 polls, 538–555 ms.
  ['PUT', '/ISAPI/AccessControl/UserInfoDetail/Delete', 250],
  ['GET', '/ISAPI/AccessControl/UserInfoDetail/DeleteProcess', 250],
  ['PUT', /^\/ISAPI\/AccessControl\/UserRightWeekPlanCfg\/\d+$/, 200],
  ['PUT', /^\/ISAPI\/AccessControl\/UserRightPlanTemplate\/\d+$/, 200],
];

export type FleetDevice = { readonly port: number; readonly login: string; readonly password: string };

/** What one terminal holds: counts, and a person's template (`null` — not there). */
export type FleetCounts = { readonly users: number; readonly faces: number };

export class FakeIsapiFleet {
  private constructor(
    private readonly process: ReturnType<typeof Bun.spawn>,
    private readonly controlUrl: string,
    readonly devices: readonly FleetDevice[],
  ) {}

  /** Starts `count` fakes in a child process; their event streams are «not supported» — poll only. */
  static async start(count: number): Promise<FakeIsapiFleet> {
    const child = Bun.spawn(['bun', import.meta.path, String(count)], { stdout: 'pipe', stderr: 'inherit' });
    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
    let text = '';
    while (!text.includes('\n')) {
      const { value, done } = await reader.read();
      if (done) throw new Error('Fake fleet exited before reporting its ports');
      text += new TextDecoder().decode(value);
    }
    reader.releaseLock();
    const ready = JSON.parse(text.slice(0, text.indexOf('\n'))) as { control: number; devices: FleetDevice[] };
    return new FakeIsapiFleet(child, `http://127.0.0.1:${ready.control}`, ready.devices);
  }

  /** Slow answers by `SLOW_TERMINAL_MS`, or at once. */
  async setSlow(slow: boolean): Promise<void> {
    await this.call('POST', `/slow?on=${slow}`);
  }

  /** On which terminals the person is, by index of `devices`. */
  async presence(employeeNo: string): Promise<boolean[]> {
    return this.call('GET', `/presence?employeeNo=${employeeNo}`);
  }

  /** employeeNo → the template of its RightPlan, of one terminal. */
  async templates(device: number): Promise<Record<string, string>> {
    return this.call('GET', `/templates?device=${device}`);
  }

  async counts(): Promise<FleetCounts[]> {
    return this.call('GET', '/counts');
  }

  /** Appends `perDevice` access events to each terminal's log (and its stream). */
  async addEvents(perDevice: number): Promise<void> {
    await this.call('POST', `/events?perDevice=${perDevice}`);
  }

  /** Allows event streams (for the fleet memory run); by default `subscribeEvent` is «not supported». */
  async allowStreams(): Promise<void> {
    await this.call('POST', '/streams');
  }

  /** Open event streams over the fleet. */
  async subscriptions(): Promise<number> {
    return this.call('GET', '/subscriptions');
  }

  async stop(): Promise<void> {
    await this.call('POST', '/stop').catch(() => undefined);
    await this.process.exited;
  }

  private async call<T>(method: string, path: string): Promise<T> {
    const response = await fetch(`${this.controlUrl}${path}`, { method });
    if (!response.ok) throw new Error(`Fake fleet ${method} ${path}: ${response.status}`);
    return (await response.json()) as T;
  }
}

/** The child: `bun fake-isapi-fleet.ts <count>`. */
async function serveFleet(count: number): Promise<void> {
  const fakes: FakeIsapiDevice[] = Array.from({ length: count }, (_, i) =>
    startFakeIsapiDevice({ identity: { serialNumber: `DS-LOAD-${String(i).padStart(4, '0')}` } }),
  );
  const SUBSCRIBE = '/ISAPI/Event/notification/subscribeEvent';
  const streams = fakes.map((fake) => fake.routeOf('POST', SUBSCRIBE)!);
  for (const fake of fakes) fake.route('POST', SUBSCRIBE, () => notSupportResponse());

  // Nothing asserts on the journal here, and it keeps every body — faces included.
  const clearing = setInterval(() => {
    for (const fake of fakes) fake.clearJournal();
  }, 1_000);

  const json = (value: unknown) => Response.json(value);
  const control = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (request) => {
      const url = new URL(request.url);
      switch (`${request.method} ${url.pathname}`) {
        case 'POST /slow':
          for (const fake of fakes) {
            fake.clearFaults();
            if (url.searchParams.get('on') === 'true') {
              for (const [method, path, ms] of SLOW_TERMINAL_MS) fake.inject({ kind: 'delay', ms }, { method, path });
            }
          }
          return json(true);
        case 'GET /presence': {
          const employeeNo = url.searchParams.get('employeeNo')!;
          return json(fakes.map((fake) => fake.accessRights.user(employeeNo) !== undefined));
        }
        case 'GET /templates': {
          const fake = fakes[Number(url.searchParams.get('device'))]!;
          return json(Object.fromEntries(fake.accessRights.users.map((user) => [user.employeeNo, user.RightPlan[0]?.planTemplateNo ?? ''])));
        }
        case 'GET /counts':
          return json(
            fakes.map((fake) => {
              const users = fake.accessRights.users;
              return {
                users: users.length,
                faces: users.filter((user) => fake.accessRights.faceOf(user.employeeNo) !== undefined).length,
              };
            }),
          );
        case 'POST /events': {
          const perDevice = Number(url.searchParams.get('perDevice'));
          for (const fake of fakes) {
            fake.addEvents(...Array.from({ length: perDevice }, () => ({ major: 5, minor: 75, employeeNoString: '1', currentVerifyMode: 'face' })));
          }
          return json(true);
        }
        case 'POST /streams':
          fakes.forEach((fake, i) => fake.route('POST', SUBSCRIBE, streams[i]!));
          return json(true);
        case 'GET /subscriptions':
          return json(fakes.reduce((sum, fake) => sum + fake.subscriptions, 0));
        case 'POST /stop':
          setTimeout(async () => {
            clearInterval(clearing);
            await Promise.all(fakes.map((fake) => fake.stop()));
            await control.stop(true);
            process.exit(0);
          }, 0);
          return json(true);
        default:
          return new Response(null, { status: 404 });
      }
    },
  });

  const devices: FleetDevice[] = fakes.map((fake) => ({ port: fake.port, ...fake.credentials }));
  console.log(JSON.stringify({ control: control.port, devices }));
}

if (import.meta.main) await serveFleet(Number(process.argv[2] ?? 1));
