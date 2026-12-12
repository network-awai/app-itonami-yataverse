import {
  BufferSource, BufferTarget, EncodedAudioPacketSource, EncodedPacketSink, Input,
  MATROSKA, MP3, MP4, MPEG_TS, MpegTsOutputFormat, Output, QTFF, WEBM, type InputAudioTrack,
} from 'mediabunny';
import { decodeAacTrack } from './foundry-media-aac.mts';
import { decodeMp3 } from './foundry-media-mp3.mts';

export const TS_MEDIA_TYPE = 'video/mp2t';
const M4A_MEDIA_TYPE = 'audio/mp4';
export const mediaVideoFormats = [MP4, QTFF, WEBM, MATROSKA, MPEG_TS];
const mediaTypes = new Map([
  [MP4, 'video/mp4'], [QTFF, 'video/quicktime'], [WEBM, 'video/webm'], [MATROSKA, 'video/x-matroska'],
  [MPEG_TS, TS_MEDIA_TYPE],
] as const satisfies ReadonlyArray<readonly [typeof mediaVideoFormats[number], string]>);
const videoMediaTypes = new Set<string>(mediaTypes.values());

export function isVideoContainerType(mediaType: string) {
  return videoMediaTypes.has(mediaType.toLowerCase().split(';', 1)[0].trim());
}

export function isM4aType(mediaType: string) {
  return [M4A_MEDIA_TYPE, 'audio/x-m4a'].includes(mediaType.toLowerCase().split(';', 1)[0].trim());
}

export async function detectMediaContainer(bytes: Uint8Array): Promise<string | undefined> {
  if (bytes.length < 12) return undefined;
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ebml = header.getUint32(0) === 0x1a45dfa3;
  const quickTimeOrMp4 = [0x66747970, 0x6d6f6f76, 0x6d646174, 0x77696465].includes(header.getUint32(4));
  const transportStream = bytes[0] === 0x47 && bytes[188] === 0x47 && bytes[376] === 0x47;
  if (!ebml && !quickTimeOrMp4 && !transportStream) return undefined;
  const input = new Input({ source: new BufferSource(bytes), formats: mediaVideoFormats });
  try {
    const format = await input.getFormat();
    if (format === MPEG_TS ? (await input.getTracks()).length > 0 : await input.getPrimaryVideoTrack()) {
      return mediaTypes.get(format);
    }
    if (format === MP4 || format === QTFF) {
      const codec = await (await input.getPrimaryAudioTrack())?.getCodec();
      if (codec === 'aac' || codec === 'mp3') return M4A_MEDIA_TYPE;
    }
  } catch {
    return undefined;
  } finally {
    input.dispose();
  }
}

async function extractTrack(input: Input) {
  const track = await input.getPrimaryAudioTrack();
  if (!track) throw new Error('Media container has no audio track');
  return track;
}

async function muxTransportAudio(track: InputAudioTrack, outputLimit: number): Promise<Uint8Array> {
  const codec = await track.getCodec();
  if (codec !== 'mp3' && codec !== 'aac') throw new Error('Unsupported MPEG-TS audio codec');
  const decoderConfig = await track.getDecoderConfig();
  if (!decoderConfig) throw new Error('Missing audio codec configuration');
  const target = new BufferTarget();
  const output = new Output({
    target,
    format: new MpegTsOutputFormat({
      onPacket(data, position) {
        if (position + data.byteLength > outputLimit) throw new Error('MPEG-TS exceeded the result limit');
      },
    }),
  });
  const source = new EncodedAudioPacketSource(codec);
  output.addAudioTrack(source);
  let firstTimestamp: number | undefined;
  try {
    await output.start();
    for await (const packet of new EncodedPacketSink(track).packets()) {
      const first = firstTimestamp === undefined;
      firstTimestamp ??= packet.timestamp;
      await source.add(packet.clone({ timestamp: packet.timestamp - firstTimestamp }), first ? { decoderConfig } : undefined);
    }
    if (firstTimestamp === undefined) throw new Error('Media container has no audio packets');
    await output.finalize();
    if (!target.buffer?.byteLength) throw new Error('MPEG-TS contains no output packets');
    return new Uint8Array(target.buffer);
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  }
}

export async function muxMp3AsTransportStream(bytes: Uint8Array, outputLimit: number): Promise<Uint8Array> {
  const input = new Input({ source: new BufferSource(bytes), formats: [MP3] });
  try {
    return await muxTransportAudio(await extractTrack(input), outputLimit);
  } finally {
    input.dispose();
  }
}

async function collectMp3(track: InputAudioTrack, limit: number) {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const { data } of new EncodedPacketSink(track).packets()) {
    if (data.byteLength === 0) continue;
    size += data.byteLength;
    if (size > limit || parts.length >= 50_000) throw new Error('Extracted audio exceeded the size limit');
    parts.push(data);
  }
  if (size === 0) throw new Error('Media container has no audio packets');
  const mp3 = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    mp3.set(part, offset);
    offset += part.byteLength;
  }
  return mp3;
}

async function decodeAudioTrack(track: InputAudioTrack, inputLimit: number) {
  const codec = await track.getCodec();
  if (codec === 'aac') return decodeAacTrack(track);
  if (codec === 'mp3') return decodeMp3(await collectMp3(track, inputLimit));
  throw new Error('Unsupported audio codec');
}

export async function readContainerPcm(bytes: Uint8Array) {
  const input = new Input({ source: new BufferSource(bytes), formats: [MP4, QTFF] });
  try {
    return await decodeAudioTrack(await extractTrack(input), bytes.byteLength);
  } finally {
    input.dispose();
  }
}

export async function extractContainerAudio(
  bytes: Uint8Array, output: 'mp3' | 'ts' | 'wav', outputLimit: number,
) {
  const input = new Input({ source: new BufferSource(bytes), formats: mediaVideoFormats });
  try {
    const track = await extractTrack(input);
    if (output === 'ts') return { type: 'ts', bytes: await muxTransportAudio(track, outputLimit) } as const;
    if (output === 'mp3' && await track.getCodec() === 'mp3') {
      return { type: 'mp3', bytes: await collectMp3(track, outputLimit) } as const;
    }
    return { type: 'pcm', audio: await decodeAudioTrack(track, bytes.byteLength) } as const;
  } finally {
    input.dispose();
  }
}
