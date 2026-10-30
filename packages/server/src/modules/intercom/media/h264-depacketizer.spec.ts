import { describe, expect, it } from 'bun:test';
import { H264Depacketizer, MAX_ACCESS_UNIT_BYTES, type AccessUnit } from './h264-depacketizer';

const SPS = [0x67, 0x42, 0x00, 0x32, 0xab, 0xcd];
const SPS_2 = [0x67, 0x4d, 0x00, 0x1f, 0xf4];
const PPS = [0x68, 0xce, 0x38, 0x80];
const IDR = [0x65, 0x88, 0x84, 0x21, 0x43];
const P = [0x41, 0x9a, 0x02, 0x03];
const P_2 = [0x41, 0x9a, 0x05, 0x06];

/** NAL из Annex B: разрез по `00 00 00 01`. */
function nalsOf(unit: AccessUnit): number[][] {
  const nals: number[][] = [];
  const data = [...unit.data];
  for (let i = 0; i < data.length; ) {
    expect(data.slice(i, i + 4)).toEqual([0, 0, 0, 1]);
    let next = i + 4;
    while (next < data.length && !(data[next] === 0 && data[next + 1] === 0 && data[next + 2] === 0 && data[next + 3] === 1)) next++;
    nals.push(data.slice(i + 4, next));
    i = next;
  }
  return nals;
}

function stapA(...nals: number[][]): number[] {
  return [0x78, ...nals.flatMap((nal) => [nal.length >> 8, nal.length & 0xff, ...nal])];
}

/** FU-A из NAL: индикатор с F/NRI исходного, заголовок с S/E и его типом. */
function fuA(nal: number[], parts: number): number[][] {
  const body = nal.slice(1);
  const size = Math.ceil(body.length / parts);
  return Array.from({ length: parts }, (_, index) => [
    (nal[0]! & 0xe0) | 28,
    (index === 0 ? 0x80 : 0) | (index === parts - 1 ? 0x40 : 0) | (nal[0]! & 0x1f),
    ...body.slice(index * size, (index + 1) * size),
  ]);
}

/** Поток пакетов с seq по порядку (начало у края 16 бит: переход 65535 → 0 — не потеря). */
function stream(parameterSets: number[][] = []) {
  const units: AccessUnit[] = [];
  const depacketizer = new H264Depacketizer((unit) => units.push(unit), parameterSets.map((nal) => Uint8Array.from(nal)));
  let seq = 0xfffe;
  return {
    units,
    depacketizer,
    push(payload: number[], timestamp: number, marker = false): void {
      depacketizer.push({ marker, payloadType: 96, sequence: seq++ & 0xffff, timestamp, ssrc: 1, payload: Uint8Array.from(payload) });
    },
    /** Пакет потерян: следующий придёт с разрывом seq. */
    lose(): void {
      seq += 1;
    },
    keyframe(timestamp: number): void {
      this.push(SPS, timestamp);
      this.push(PPS, timestamp);
      this.push(IDR, timestamp, true);
    },
  };
}

describe('H264Depacketizer', () => {
  it('одиночный NAL', () => {
    const s = stream();
    s.keyframe(0);
    s.push(P, 3600, true);
    expect(s.units.map((unit) => ({ ts: unit.timestamp90k, key: unit.keyframe, nals: nalsOf(unit) }))).toEqual([
      { ts: 0, key: true, nals: [SPS, PPS, IDR] },
      { ts: 3600, key: false, nals: [P] },
    ]);
    expect([...s.depacketizer.sps!]).toEqual(SPS);
  });

  it('STAP-A раскладывается', () => {
    const s = stream();
    s.push(stapA(SPS, PPS, IDR), 0, true);
    expect(s.units).toHaveLength(1);
    expect(s.units[0]!.keyframe).toBe(true);
    expect(nalsOf(s.units[0]!)).toEqual([SPS, PPS, IDR]);
    // Длина внутри STAP-A вылезает за пакет — кадр брошен, ждём IDR.
    s.push([...stapA(P).slice(0, -1)], 3600, true);
    s.push(P, 7200, true);
    s.push([0x78, 0x00], 10800, true);
    expect(s.units).toHaveLength(1);
  });

  it('FU-A собирается', () => {
    const s = stream();
    const idr = [0x65, ...Array.from({ length: 30 }, (_, i) => i + 1)];
    s.push(SPS, 0);
    s.push(PPS, 0);
    for (const [index, part] of fuA(idr, 3).entries()) s.push(part, 0, index === 2);
    expect(s.units).toHaveLength(1);
    expect(nalsOf(s.units[0]!)).toEqual([SPS, PPS, idr]);
    expect(s.units[0]!.keyframe).toBe(true);
  });

  it('FU-A без начала, начало поверх недособранного и кадр, кончившийся посреди FU-A, — брошены', () => {
    const s = stream([SPS, PPS]);
    const idr = [0x65, 1, 2, 3, 4, 5, 6];
    const [start, middle, end] = fuA(idr, 3);
    // Середина и конец без начала (seq подряд — начало не пришло от самого терминала).
    s.push(middle!, 0);
    s.push(end!, 0, true);
    // Два начала подряд.
    s.push(start!, 3600);
    s.push(start!, 3600);
    s.push(end!, 3600, true);
    // marker посреди FU-A.
    s.push(start!, 7200, true);
    // Слишком короткий FU-A.
    s.push([0x7c, 0x85], 10800, true);
    expect(s.units).toHaveLength(0);
    s.push(start!, 14400);
    s.push(middle!, 14400);
    s.push(end!, 14400, true);
    expect(nalsOf(s.units[0]!)).toEqual([SPS, PPS, idr]);
  });

  it('потерянный пакет — кадр брошен, ждём IDR', () => {
    const s = stream();
    s.keyframe(0);
    s.push(P, 3600, true);
    s.lose();
    s.push(P_2, 7200, true); // кадр после разрыва
    s.push(P, 10800, true); // P без опоры
    expect(s.units).toHaveLength(2);
    s.keyframe(14400);
    s.push(P, 18000, true);
    expect(s.units.map((unit) => unit.timestamp90k)).toEqual([0, 3600, 14400, 18000]);

    // Разрыв посреди FU-A ключевого кадра: кадр брошен, следующий IDR — целиком.
    const idr = [0x65, ...Array.from({ length: 12 }, (_, i) => i + 1)];
    const [start, , end] = fuA(idr, 3);
    s.push(SPS, 21600);
    s.push(start!, 21600);
    s.lose(); // середина
    s.push(end!, 21600, true);
    s.push(P, 25200, true);
    expect(s.units).toHaveLength(4);
    s.keyframe(28800);
    expect(s.units.at(-1)!.timestamp90k).toBe(28800);
  });

  it('потерянный конец кадра без marker: брошены и он, и кадр, с которого поток продолжился', () => {
    const s = stream();
    s.keyframe(0);
    s.push(P, 3600); // хвост этого кадра потерян
    s.lose();
    s.push(SPS, 7200);
    s.push(PPS, 7200);
    s.push(IDR, 7200, true); // мог потерять голову — тоже брошен
    expect(s.units.map((unit) => unit.timestamp90k)).toEqual([0]);
    s.keyframe(10800);
    expect(s.units.map((unit) => unit.timestamp90k)).toEqual([0, 10800]);
  });

  it('SPS/PPS добавляются к IDR', () => {
    const s = stream();
    s.keyframe(0);
    s.push(IDR, 3600, true);
    expect(nalsOf(s.units[1]!)).toEqual([SPS, PPS, IDR]);
    // Новый SPS в потоке — к следующему IDR идёт он, на своё место — перед PPS.
    s.push(SPS_2, 7200);
    s.push(IDR, 7200, true);
    expect(nalsOf(s.units[2]!)).toEqual([SPS_2, PPS, IDR]);
    // P-кадру параметры не добавляются.
    s.push(P, 10800, true);
    expect(nalsOf(s.units[3]!)).toEqual([P]);
  });

  it('SPS/PPS из SDP — к первому IDR, если в потоке их нет', () => {
    const s = stream([SPS, PPS]);
    s.push(IDR, 0, true);
    expect(nalsOf(s.units[0]!)).toEqual([SPS, PPS, IDR]);
  });

  it('граница кадра по marker и по timestamp', () => {
    const s = stream();
    s.push(SPS, 0);
    s.push(PPS, 0);
    s.push(IDR, 0); // без marker: кадр закончится сменой метки
    expect(s.units).toHaveLength(0);
    s.push(P, 3600); // первый срез следующего кадра
    expect(s.units.map((unit) => unit.timestamp90k)).toEqual([0]);
    s.push(P_2, 3600, true); // второй срез, marker
    expect(s.units).toHaveLength(2);
    expect(nalsOf(s.units[1]!)).toEqual([P, P_2]);
  });

  it('без SPS кадры не отдаются', () => {
    const s = stream();
    s.push(IDR, 0, true);
    s.push(PPS, 3600);
    s.push(IDR, 3600, true);
    // SPS короче 4 байт — без профиля и уровня, параметром не считается.
    s.push([0x67, 0x42, 0x00], 7200);
    s.push(IDR, 7200, true);
    expect(s.units).toHaveLength(0);
    expect(s.depacketizer.sps).toBeNull();
    s.keyframe(10800);
    expect(s.units.map((unit) => unit.timestamp90k)).toEqual([10800]);
  });

  it('пустые пакеты со своей нумерацией перед IDR (живой терминал, шаг 177) — не разрыв, IDR отдаётся', () => {
    const s = stream();
    s.keyframe(0);
    s.push(P, 3600, true);
    // Как у F-KD-3323PMC: два пустых пакета с marker и seq из другого счётчика, затем SPS, PPS, IDR по порядку.
    for (const sequence of [17_083, 17_084]) {
      s.depacketizer.push({ marker: true, payloadType: 96, sequence, timestamp: 7200, ssrc: 1, payload: new Uint8Array(0) });
    }
    s.keyframe(7200);
    s.push(P, 10800, true);
    // Пустой пакет в основной нумерации — тоже не разрыв.
    s.push([], 14400, true);
    s.push(P_2, 14400, true);
    expect(s.units.map((unit) => [unit.timestamp90k, unit.keyframe])).toEqual([
      [0, true],
      [3600, false],
      [7200, true],
      [10800, false],
      [14400, false],
    ]);
  });

  it('P-кадры до первого IDR, пустые и неподдерживаемые пакеты не отдаются', () => {
    const s = stream([SPS, PPS]);
    s.push(P, 0, true);
    s.push([], 3600, true);
    s.push([0x79, 0x00, 0x01], 7200, true); // STAP-B
    s.push([0x7d, 0x85, 0x01], 10800, true); // FU-B
    expect(s.units).toHaveLength(0);
  });

  it('кадр больше предела брошен, следующий IDR отдаётся', () => {
    const s = stream([SPS, PPS]);
    const piece = 60 * 1024;
    const middle = [0x7c, 0x05, ...Array<number>(piece).fill(7)];
    s.push([0x7c, 0x85, 1], 0);
    for (let sent = 0; sent <= MAX_ACCESS_UNIT_BYTES; sent += piece) s.push(middle, 0);
    s.push([0x7c, 0x45, 2], 0, true);
    expect(s.units).toHaveLength(0);
    s.push(IDR, 3600, true);
    expect(s.units).toHaveLength(1);
  });
});
