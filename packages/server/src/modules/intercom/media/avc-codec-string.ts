const NAL_TYPE_SPS = 7;

function hexByte(value: number): string {
  return value.toString(16).padStart(2, '0');
}

/**
 * Строка кодека для `VideoDecoder.configure` (WebCodecs; RFC 6381, §3.3) из SPS:
 * `avc1.` + profile_idc, байт флагов ограничений и level_idc — три байта сразу за
 * заголовком NAL. Терминал: `avc1.420032` (Baseline, уровень 5.0), хотя в SDP
 * заявлен `4D0014` (разведка 173, Д6) — поэтому только из SPS потока.
 *
 * `sps` — NAL без стартового кода, с байтом заголовка.
 */
export function avcCodecString(sps: Uint8Array): string {
  if (sps.length < 4 || (sps[0]! & 0x1f) !== NAL_TYPE_SPS) throw new Error('avcCodecString expects an SPS NAL unit');
  return `avc1.${hexByte(sps[1]!)}${hexByte(sps[2]!)}${hexByte(sps[3]!)}`;
}
