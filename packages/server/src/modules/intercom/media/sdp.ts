/**
 * Разбор SDP из ответа `DESCRIBE` (RFC 4566) — только то, что нужно сессии:
 * треки, их payload type, кодек, частота, `a=control` и параметры `fmtp`.
 *
 * Терминалу в SDP верить нельзя целиком (разведка 173, Д6): `packetization-mode=0`
 * и `profile-level-id=4D0014` заявлены, а поток идёт FU-A с SPS `avc1.420032`,
 * `sprop-parameter-sets` нет. Поэтому кодек видео берётся из SPS потока, а SDP
 * говорит лишь, какие треки есть и как их адресовать.
 */
export interface SdpTrack {
  /** `video`, `audio` или что-то ещё из строки `m=`. */
  readonly media: string;
  /** Первый формат строки `m=` — тот, что сервер и шлёт. */
  readonly payloadType: number;
  /** Имя кодека из `a=rtpmap` в верхнем регистре (`H264`, `PCMU`); у статических типов — из RFC 3551. */
  readonly encoding: string;
  readonly clockRate: number;
  /** `a=control` трека как есть — относительный (`trackID=1`) или полный URL. */
  readonly control: string | null;
  /** `a=fmtp` своего payload type: имена в нижнем регистре. */
  readonly fmtp: ReadonlyMap<string, string>;
}

export interface SessionDescription {
  /** `a=control` уровня сессии (у терминала — `*`). */
  readonly control: string | null;
  readonly tracks: readonly SdpTrack[];
}

/** Статические payload types звука (RFC 3551, табл. 4): `a=rtpmap` для них необязателен. */
const STATIC_PAYLOAD_TYPES: ReadonlyMap<number, { encoding: string; clockRate: number }> = new Map([
  [0, { encoding: 'PCMU', clockRate: 8000 }],
  [8, { encoding: 'PCMA', clockRate: 8000 }],
]);

interface TrackDraft {
  media: string;
  payloadType: number;
  rtpmap: string | null;
  fmtp: string | null;
  control: string | null;
}

export function parseSdp(text: string): SessionDescription {
  let sessionControl: string | null = null;
  const drafts: TrackDraft[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('m=')) {
      const [media = '', , , format = ''] = line.slice(2).split(/\s+/);
      drafts.push({ media, payloadType: Number.parseInt(format, 10), rtpmap: null, fmtp: null, control: null });
      continue;
    }
    if (!line.startsWith('a=')) continue;
    const colon = line.indexOf(':');
    const name = colon < 0 ? line.slice(2) : line.slice(2, colon);
    const value = colon < 0 ? '' : line.slice(colon + 1).trim();
    const track = drafts.at(-1);
    if (name === 'control') {
      if (track) track.control = value;
      else sessionControl = value;
    } else if (track && (name === 'rtpmap' || name === 'fmtp')) {
      // `a=rtpmap:96 H264/90000` — атрибут своего payload type, чужие пропускаются.
      const space = value.indexOf(' ');
      if (Number.parseInt(value.slice(0, space), 10) === track.payloadType) track[name] = value.slice(space + 1).trim();
    }
  }
  return { control: sessionControl, tracks: drafts.map(finishTrack) };
}

function finishTrack(draft: TrackDraft): SdpTrack {
  let encoding = '';
  let clockRate = 0;
  if (draft.rtpmap) {
    const [name = '', rate = ''] = draft.rtpmap.split('/');
    encoding = name.toUpperCase();
    clockRate = Number.parseInt(rate, 10) || 0;
  } else {
    const known = STATIC_PAYLOAD_TYPES.get(draft.payloadType);
    if (known) ({ encoding, clockRate } = known);
  }
  const fmtp = new Map<string, string>();
  for (const pair of draft.fmtp?.split(';') ?? []) {
    const eq = pair.indexOf('=');
    if (eq > 0) fmtp.set(pair.slice(0, eq).trim().toLowerCase(), pair.slice(eq + 1).trim());
  }
  return { media: draft.media, payloadType: draft.payloadType, encoding, clockRate, control: draft.control, fmtp };
}

/** SPS и PPS из `sprop-parameter-sets` (RFC 6184, §8.1) — NAL без стартового кода. У терминала их нет. */
export function spropParameterSets(track: SdpTrack): Uint8Array[] {
  const value = track.fmtp.get('sprop-parameter-sets');
  if (!value) return [];
  return value
    .split(',')
    .map((part) => new Uint8Array(Buffer.from(part.trim(), 'base64')))
    .filter((nal) => nal.length > 0);
}

/**
 * URL трека для `SETUP` (RFC 2326, C.1.1): полный `a=control` — как есть, `*` или
 * пусто — сам базовый, иначе — относительно базового. Базовый — `Content-Base` или
 * URL запроса `DESCRIBE` (терминал `Content-Base` не шлёт).
 */
export function resolveControlUrl(base: string, control: string | null): string {
  if (!control || control === '*') return base;
  if (/^rtsps?:\/\//i.test(control)) return control;
  return `${base.replace(/\/+$/, '')}/${control}`;
}
