import { describe, expect, it } from 'bun:test';
import { probeMatchOf } from '../../../../testing/fake-sadp-responder';
import { buildInquiry, parseProbeMatch } from './sadp-messages';

const UUID = '857BC5D9-A96D-4BC8-8DFC-BC2EBEF33555';
const LIMIT = 16_384;

const terminal = {
  serialNumber: 'F-KD-3323PMC20260629V044840ENGF1234567',
  macAddress: '88:DE:39:12:AB:CD',
  host: '192.168.0.125',
  gateway: '192.168.0.1',
};

describe('SADP: запрос и разбор ответа (шаг 222, разведка В23–В24)', () => {
  it('inquiry — точное тело, которое понимает терминал', () => {
    expect(buildInquiry(UUID).toString('utf8')).toBe(
      `<?xml version="1.0" encoding="utf-8"?><Probe><Uuid>${UUID}</Uuid><Types>inquiry</Types></Probe>`,
    );
  });

  it('образец разведки: поля в виде deviceInfo — MAC с двоеточиями, пробел перед build', () => {
    expect(parseProbeMatch(probeMatchOf(terminal, UUID), UUID, LIMIT)).toEqual({
      macAddress: '88:DE:39:12:AB:CD',
      serialNumber: 'F-KD-3323PMC20260629V044840ENGF1234567',
      model: 'F-KD-3323PMC',
      firmwareVersion: 'V4.48.40 build 260629',
      host: '192.168.0.125',
      mask: '255.255.255.0',
      gateway: '192.168.0.1',
      httpPort: 80,
      activated: true,
    });
  });

  it('Uuid сравнивается без учёта регистра; чужой Uuid — не наш поиск', () => {
    expect(parseProbeMatch(probeMatchOf(terminal, UUID.toLowerCase()), UUID, LIMIT)).not.toBeNull();
    expect(parseProbeMatch(probeMatchOf(terminal, 'AAAAAAAA-0000-0000-0000-000000000000'), UUID, LIMIT)).toBeNull();
  });

  it('неактивированный — activated: false', () => {
    expect(parseProbeMatch(probeMatchOf({ ...terminal, activated: false }, UUID), UUID, LIMIT)?.activated).toBe(false);
  });

  it('кривые маска, шлюз и порт — null в поле, устройство остаётся', () => {
    const parsed = parseProbeMatch(probeMatchOf({ ...terminal, mask: 'x', gateway: '300.1.1.1', httpPort: 0 }, UUID), UUID, LIMIT);
    expect(parsed).toMatchObject({ mask: null, gateway: null, httpPort: null });
  });

  it('не ProbeMatch, битый XML, DOCTYPE, огромное тело — null', () => {
    const good = probeMatchOf(terminal, UUID);
    expect(parseProbeMatch(`<?xml version="1.0"?><Probe><Uuid>${UUID}</Uuid></Probe>`, UUID, LIMIT)).toBeNull();
    expect(parseProbeMatch(good.slice(0, 200), UUID, LIMIT)).toBeNull();
    expect(parseProbeMatch(`<!DOCTYPE x [<!ENTITY a "b">]>${good.replace(/<\?xml[^>]*>/, '')}`, UUID, LIMIT)).toBeNull();
    expect(parseProbeMatch(good.replace('</ProbeMatch>', `<Pad>${'x'.repeat(LIMIT)}</Pad></ProbeMatch>`), UUID, LIMIT)).toBeNull();
  });

  it('поле длиннее 128 символов, MAC или адрес не по форме — null', () => {
    expect(parseProbeMatch(probeMatchOf({ ...terminal, serialNumber: 'S'.repeat(129) }, UUID), UUID, LIMIT)).toBeNull();
    expect(parseProbeMatch(probeMatchOf({ ...terminal, macAddress: '88:DE:39:12:AB' }, UUID), UUID, LIMIT)).toBeNull();
    expect(parseProbeMatch(probeMatchOf({ ...terminal, host: 'terminal.local' }, UUID), UUID, LIMIT)).toBeNull();
  });
});
