#!/usr/bin/env bun
/**
 * Фейковые терминалы для разработки без железа (аудит 2026-10): экраны
 * устройств, пульта, журнала и фотоконтроля оживают на dev-сервере.
 *
 *   bun run dev:devices                 # 2 терминала на 127.0.0.1:18101, :18102
 *   bun run dev:devices -- --count 4 --interval 10
 *
 * Это тот же фейк, что в тестах (`testing/fake-isapi-device.ts`, профиль
 * F-KD-3323PMC): digest, курсор событий, поток, люди и расписания, двери.
 * Терминалы добавляются в интерфейсе («Устройства» → «Добавить») по адресу,
 * логину и паролю из вывода. Сервер по умолчанию не ходит на loopback —
 * в .env разработки нужен 127.0.0.0/8 в DEVICE_ALLOWED_NETWORKS.
 *
 * Раз в `--interval` секунд случайный терминал пишет событие: проход по лицу
 * сотрудника, уже записанного в этот терминал синхронизацией, или — если
 * таких нет — отказ «лицо не распознано». Состояние — только в памяти:
 * после перезапуска скрипта терминалы пустые, сервер перезальёт их сам.
 *
 * Видео (шаг 177): у каждого терминала свой фейковый RTSP-сервер с тестовой
 * таблицей по кругу (`testing/assets/test-pattern.h264`) — окно «Видео и
 * разговор» показывает картинку. Голос оператора фейк принимает и выбрасывает.
 *
 * Ещё один терминал — на следующем порту, модель DS-K1T671M не из справочника
 * (шаг 230): на нём видно, как проверка связи отказывает «не поддерживается».
 *
 * `--sadp` (шаг 222): терминалы отвечают и на поиск в сети. Ответчик слушает
 * 0.0.0.0:37020 и вступает в группу SADP на каждом интерфейсе — рассылка
 * dev-сервера доходит до него петлёй multicast этого же компьютера. Отвечает за
 * все фейки (адрес 127.0.0.1, порт — в HttpPort), за DS-K1T671M и за один
 * неактивированный без HTTP. Одновременно с SADP Tool не запустится: порт 37020 занят.
 *
 * Звонок домофона (шаг 179) — команды в консоли скрипта: `ring 1` — посетитель
 * нажал «Центр» на первом терминале, `cancel 1` — ушёл, не дождавшись. Звонок
 * придёт адресатам номера «Центра» (справочник номеров домофона).
 *
 * Снимок звонящего (шаг 217): `Streaming/channels/101/picture` отдаёт
 * `testing/assets/caller-snapshot.jpg` — у пропущенного вызова на главной миниатюра.
 */
import { fileURLToPath } from 'node:url';
import { DEFAULT_CREDENTIALS, startFakeIsapiDevice, type FakeIsapiDevice } from '../packages/server/src/testing/fake-isapi-device';
import { loadTestPattern, startFakeRtspServer, type FakeRtspServer } from '../packages/server/src/testing/fake-rtsp-server';
import { startFakeSadpResponder, type FakeSadpDevice, type FakeSadpResponder } from '../packages/server/src/testing/fake-sadp-responder';
import { SADP_PORT, serverSadpInterfaces } from '../packages/server/src/modules/devices/discovery/isapi/sadp-transport';

const FIRST_PORT = 18101;

const count = Number(argument('--count') ?? 2);
const intervalSeconds = Number(argument('--interval') ?? 20);
const sadp = process.argv.includes('--sadp');
/** Ответы поиска в сети: заполняются вместе с фейками. */
const sadpAnswers: FakeSadpDevice[] = [];
const loopbackAnswer = { host: '127.0.0.1', mask: '255.0.0.0', gateway: '127.0.0.1' };

if (!Number.isInteger(count) || count < 1 || count > 20) fail('--count: от 1 до 20');
if (!Number.isFinite(intervalSeconds) || intervalSeconds < 0) fail('--interval: секунды, 0 — без событий');

const video = await loadTestPattern();
const snapshot = await Bun.file(fileURLToPath(new URL('../packages/server/src/testing/assets/caller-snapshot.jpg', import.meta.url))).bytes();
const devices: FakeIsapiDevice[] = [];
const cameras: FakeRtspServer[] = [];
for (let index = 0; index < count; index += 1) {
  const suffix = String(index + 1).padStart(2, '0');
  const camera = await startFakeRtspServer({ username: DEFAULT_CREDENTIALS.login, password: DEFAULT_CREDENTIALS.password, video });
  cameras.push(camera);
  devices.push(
    startFakeIsapiDevice({
      port: FIRST_PORT + index,
      // Порт RTSP терминал сообщает в Security/adminAccesses — сервер читает его оттуда.
      rtsp: { port: camera.port },
      // Свой серийный номер и MAC у каждого: сервер узнаёт терминал по ним.
      identity: { serialNumber: `DEVFAKE0000${suffix}`, macAddress: `02:00:00:00:00:${suffix}` },
    }),
  );
  devices.at(-1)!.route('GET', '/ISAPI/Streaming/channels/101/picture', () =>
    new Response(snapshot, { headers: { 'Content-Type': 'image/jpeg' } }),
  );
  sadpAnswers.push({ serialNumber: `DEVFAKE0000${suffix}`, macAddress: `02:00:00:00:00:${suffix}`, httpPort: FIRST_PORT + index, ...loopbackAnswer });
}

// Модель не из справочника (шаг 230, ADR-0046): проверка связи с ним — отказ
// «модель не поддерживается». Без видео и событий: дальше проверки связи он не идёт.
const unsupported = startFakeIsapiDevice({
  port: FIRST_PORT + count,
  identity: { model: 'DS-K1T671M', serialNumber: 'DEVFAKEUNSUPPORTED', macAddress: '02:00:00:00:00:ff' },
});
sadpAnswers.push(
  { model: 'DS-K1T671M', serialNumber: 'DEVFAKEUNSUPPORTED', macAddress: '02:00:00:00:00:ff', httpPort: FIRST_PORT + count, ...loopbackAnswer },
  // Только на поиск: неактивированный в сеть по HTTP не выходит, выбрать его нельзя.
  { serialNumber: 'DEVFAKENOTACTIVATED', macAddress: '02:00:00:00:00:fe', activated: false, ...loopbackAnswer },
);

let responder: FakeSadpResponder | null = null;
if (sadp) {
  try {
    responder = await startFakeSadpResponder({
      devices: sadpAnswers,
      address: '0.0.0.0',
      port: SADP_PORT,
      joinGroupOn: serverSadpInterfaces().map((iface) => iface.address),
    });
  } catch (error) {
    fail(`--sadp: порт ${SADP_PORT} занят (${(error as { code?: string }).code ?? 'ошибка'}) — закройте SADP Tool и повторите`);
  }
}

process.stdout.write(`Фейковые терминалы (${count}):\n`);
for (const device of devices) {
  process.stdout.write(`  http://${device.host}:${device.port}   логин ${device.credentials.login}, пароль ${device.credentials.password}\n`);
}
process.stdout.write(
  `  http://${unsupported.host}:${unsupported.port}   логин ${unsupported.credentials.login}, пароль ${unsupported.credentials.password}` +
    ' — DS-K1T671M, модели нет в справочнике: проверка связи откажет\n',
);
process.stdout.write(
  `\nВ .env разработки: DEVICE_ALLOWED_NETWORKS=127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7\n` +
    (responder ? `Поиск в сети (SADP): устройств в ответе — ${responder.devices.length}, одно из них не активировано.\n` : '') +
    (intervalSeconds > 0 ? `Событие — раз в ${intervalSeconds} с на случайном терминале.\n` : 'События не создаются (--interval 0).\n') +
    'Звонок «Центр»: ring N, отмена: cancel N (N — номер терминала по порядку).\n' +
    'Остановка — Ctrl+C.\n',
);

if (intervalSeconds > 0) {
  setInterval(() => {
    const device = devices[Math.floor(Math.random() * devices.length)]!;
    const people = device.accessRights.users;
    const person = people[Math.floor(Math.random() * people.length)];
    if (person) {
      // 0x5/0x4b — доступ по лицу (перевод в вид — devices/driver/isapi-event-kinds.ts).
      device.addEvents({ major: 0x5, minor: 0x4b, doorNo: 1, currentVerifyMode: 'cardOrFace', employeeNoString: person.employeeNo, name: person.name });
    } else {
      // 0x5/0x50 — отказ: лицо не распознано.
      device.addEvents({ major: 0x5, minor: 0x50, doorNo: 1, currentVerifyMode: 'cardOrFace' });
    }
  }, intervalSeconds * 1000);
}

// Команды из консоли (шаг 179): «Центр» на терминале и отмена звонка.
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  for (const line of chunk.split(/\r?\n/)) {
    const [command, index] = line.trim().split(/\s+/);
    if (!command) continue;
    const device = devices[Number(index ?? 1) - 1];
    if (!device || (command !== 'ring' && command !== 'cancel')) {
      process.stdout.write('Команды: ring N, cancel N\n');
      continue;
    }
    if (command === 'ring') device.ring();
    else device.cancelCall();
    process.stdout.write(`${command === 'ring' ? 'Звонок «Центр»' : 'Отмена звонка'}: терминал ${device.port}\n`);
  }
});

const stop = async (): Promise<void> => {
  await Promise.all([...devices.map((device) => device.stop()), unsupported.stop(), ...cameras.map((camera) => camera.stop()), responder?.stop()]);
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}
