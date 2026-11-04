/**
 * Ответ SDP на INVITE терминала (шаг 216, разведка 210, С1).
 * Порядок и число `m=` — как в предложении (RFC 3264). `telephone-event` не
 * включаем: DTMF «#» открывает дверь в обход флага номера (С7).
 */

export type SdpDirection = 'sendrecv' | 'sendonly' | 'recvonly' | 'inactive';

export interface ParsedSdpMedia {
  readonly kind: string;
  readonly port: number;
  readonly proto: string;
  readonly formats: readonly number[];
  /** Первый токен формата — для отклонённой строки `m=` (порт 0). */
  readonly firstFormat: string;
  readonly direction: SdpDirection | null;
  readonly rtpmap: ReadonlyMap<number, { codec: string; clock: number }>;
  readonly fmtp: ReadonlyMap<number, string>;
}

export interface SdpAudioChoice {
  readonly payloadType: number;
  readonly codec: 'PCMU' | 'PCMA';
  /** Порт `m=audio` предложения — куда слать, пока первый пакет не зафиксирует свой. */
  readonly port: number;
}

export interface SdpVideoChoice {
  readonly payloadType: number;
  readonly port: number;
}

export interface SdpAnswerPlan {
  readonly audio: SdpAudioChoice;
  readonly video: SdpVideoChoice | null;
}

const DIRECTIONS = new Set<SdpDirection>(['sendrecv', 'sendonly', 'recvonly', 'inactive']);

interface MutableMedia {
  kind: string;
  port: number;
  proto: string;
  formats: number[];
  firstFormat: string;
  direction: SdpDirection | null;
  rtpmap: Map<number, { codec: string; clock: number }>;
  fmtp: Map<number, string>;
}

/** Разбор предложения: `m=` по порядку, `rtpmap`, `fmtp`, направление. */
export function parseSdpOffer(sdp: string): { readonly media: ParsedSdpMedia[] } {
  const lines = sdp.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  let sessionDirection: SdpDirection | null = null;
  const media: ParsedSdpMedia[] = [];
  let current: MutableMedia | null = null;
  const push = (): void => {
    if (!current) return;
    media.push({
      kind: current.kind,
      port: current.port,
      proto: current.proto,
      formats: current.formats,
      firstFormat: current.firstFormat,
      direction: current.direction ?? sessionDirection,
      rtpmap: current.rtpmap,
      fmtp: current.fmtp,
    });
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('m=')) {
      push();
      current = parseMedia(line);
      continue;
    }
    if (!current) {
      if (line.startsWith('a=') && DIRECTIONS.has(line.slice(2) as SdpDirection)) {
        sessionDirection = line.slice(2) as SdpDirection;
      }
      continue;
    }
    if (line.startsWith('a=') && DIRECTIONS.has(line.slice(2) as SdpDirection)) {
      current.direction = line.slice(2) as SdpDirection;
      continue;
    }
    const map = /^a=rtpmap:(\d+)\s+([^/]+)\/(\d+)/i.exec(line);
    if (map) {
      current.rtpmap.set(Number(map[1]), { codec: map[2]!, clock: Number(map[3]) });
      continue;
    }
    const fmtp = /^a=fmtp:(\d+)\s+(.+)$/i.exec(line);
    if (fmtp) current.fmtp.set(Number(fmtp[1]), fmtp[2]!);
  }
  push();
  return { media };
}

/**
 * PCMU, иначе PCMA. Нет обоих — `null`: станция отвечает `488`.
 * Видео — первый H.264/90000; нет видео — разговор всё равно возможен.
 */
export function planSdpAnswer(offer: string): SdpAnswerPlan | null {
  const { media } = parseSdpOffer(offer);
  let audio: SdpAudioChoice | null = null;
  let video: SdpVideoChoice | null = null;
  for (const section of media) {
    if (!audio && section.kind === 'audio') {
      const chosen = chooseAudio(section);
      if (chosen) audio = { ...chosen, port: section.port };
    } else if (!video && section.kind === 'video') {
      const payloadType = h264Payload(section);
      if (payloadType !== null) video = { payloadType, port: section.port };
    }
  }
  if (!audio) return null;
  return { audio, video };
}

/** Тело `200 OK`. Порты — наши сокеты; прочие `m=` — порт 0. `null` — нет ни PCMU, ни PCMA. */
export function renderSdpAnswer(
  offer: string,
  local: { ip: string; audioPort: number; videoPort: number },
): { readonly sdp: string; readonly plan: SdpAnswerPlan } | null {
  const plan = planSdpAnswer(offer);
  if (!plan) return null;
  const { media } = parseSdpOffer(offer);
  const lines = ['v=0', `o=reflex 1 1 IN IP4 ${local.ip}`, 's=reflex', `c=IN IP4 ${local.ip}`, 't=0 0'];
  let audioUsed = false;
  let videoUsed = false;
  for (const section of media) {
    const audio = !audioUsed && section.kind === 'audio' ? chooseAudio(section) : null;
    const videoPt = !videoUsed && section.kind === 'video' ? h264Payload(section) : null;
    if (audio) {
      audioUsed = true;
      lines.push(
        `m=audio ${local.audioPort} ${section.proto} ${audio.payloadType}`,
        `a=rtpmap:${audio.payloadType} ${audio.codec}/8000`,
        'a=sendrecv',
      );
    } else if (videoPt !== null) {
      videoUsed = true;
      lines.push(
        `m=video ${local.videoPort} ${section.proto} ${videoPt}`,
        `a=rtpmap:${videoPt} H264/90000`,
        `a=fmtp:${videoPt} packetization-mode=1`,
        'a=recvonly',
      );
    } else {
      lines.push(`m=${section.kind} 0 ${section.proto} ${section.firstFormat}`);
    }
  }
  return { sdp: `${lines.join('\r\n')}\r\n`, plan };
}

function parseMedia(line: string): MutableMedia {
  const parts = line.slice(2).split(/\s+/);
  const tokens = parts.slice(3);
  return {
    kind: parts[0] ?? 'unknown',
    port: Number(parts[1] ?? 0),
    proto: parts[2] ?? 'RTP/AVP',
    formats: tokens.map(Number).filter((value) => Number.isInteger(value)),
    firstFormat: tokens[0] ?? '0',
    direction: null,
    rtpmap: new Map(),
    fmtp: new Map(),
  };
}

/** PCMU предпочтительнее, даже если PCMA стоит в предложении раньше. */
function chooseAudio(section: ParsedSdpMedia): { payloadType: number; codec: 'PCMU' | 'PCMA' } | null {
  let pcma: number | null = null;
  for (const payloadType of section.formats) {
    const codec = audioCodec(section, payloadType);
    if (codec === 'PCMU') return { payloadType, codec };
    if (codec === 'PCMA' && pcma === null) pcma = payloadType;
  }
  return pcma === null ? null : { payloadType: pcma, codec: 'PCMA' };
}

function audioCodec(section: ParsedSdpMedia, payloadType: number): 'PCMU' | 'PCMA' | null {
  const mapped = section.rtpmap.get(payloadType);
  if (mapped) {
    if (mapped.clock !== 8000) return null;
    const name = mapped.codec.toUpperCase();
    if (name === 'PCMU' || name === 'PCMA') return name;
    return null;
  }
  if (payloadType === 0) return 'PCMU';
  if (payloadType === 8) return 'PCMA';
  return null;
}

function h264Payload(section: ParsedSdpMedia): number | null {
  for (const [payloadType, mapped] of section.rtpmap) {
    if (mapped.codec.toUpperCase() === 'H264' && mapped.clock === 90000) return payloadType;
  }
  return null;
}
