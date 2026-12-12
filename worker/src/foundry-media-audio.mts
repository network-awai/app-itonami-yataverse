import { isM4aType, muxMp3AsTransportStream, readContainerPcm, TS_MEDIA_TYPE } from './foundry-media-containers.mts';
import { decodeMp3, encodeMp3, isMp3Type, MP3_MEDIA_TYPE } from './foundry-media-mp3.mts';

export const WAV_MEDIA_TYPE = 'audio/wav';
export const WAV_CHANNEL_LIMIT = 32;
export const WAV_RATE_LIMIT = 384_000;
const defaultSampleRate = 44_100;
const waveformPeakLimit = 1_000_000;
const riffChunkLimit = 16_384;
const waveTypes = new Set([WAV_MEDIA_TYPE, 'audio/wave', 'audio/x-wav', 'audio/vnd.wave']);

export type AudioEncoding = { type: 'mp3' } | { type: 'ts' } | { type: 'wav'; sampleRate?: number; channels?: number };
export type AudioOperation =
  | { kind: 'audioConvert'; encoding: AudioEncoding }
  | { kind: 'audioChannel'; encoding: AudioEncoding; index: number }
  | { kind: 'audioChunk'; encoding: AudioEncoding; index: number; milliseconds: number };

type WaveFormat = { rate: number; channels: number; width: number; floating: boolean; channelMask: number };
export type DecodedAudio = { channels: number; rate: number; frames: number; channelMask: number; sample(frame: number, channel: number): number };
type Wave = WaveFormat & DecodedAudio;

function tag(view: DataView, offset: number) {
  return view.getUint32(offset);
}

export function hasWavSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return tag(view, 0) === 0x52494646 && tag(view, 8) === 0x57415645; // RIFF ... WAVE
}

function isWavType(mimeType: string) {
  return waveTypes.has(mimeType.toLowerCase().split(';', 1)[0].trim());
}

export function isAudioType(mimeType: string) {
  return isWavType(mimeType) || isMp3Type(mimeType) || isM4aType(mimeType);
}

function invalidWave(): never {
  throw new Error('Invalid or unsupported WAV data');
}

function format(view: DataView, start: number, length: number): WaveFormat {
  if (length < 16) invalidWave();
  let codec = view.getUint16(start, true);
  const channels = view.getUint16(start + 2, true);
  const rate = view.getUint32(start + 4, true);
  const bitDepth = view.getUint16(start + 14, true);
  const width = bitDepth / 8;
  let channelMask = 0;
  if (codec === 0xfffe) {
    const validBits = length >= 40 ? view.getUint16(start + 18, true) : 0;
    // WAVE_FORMAT_EXTENSIBLE stores PCM/float in the same containers, with padding in the low bits.
    if (length < 40 || view.getUint16(start + 16, true) < 22 || 18 + view.getUint16(start + 16, true) > length
        || validBits < 1 || validBits > bitDepth || tag(view, start + 26) !== 0
        || tag(view, start + 30) !== 0x10008000 || tag(view, start + 34) !== 0x00aa0038
        || view.getUint16(start + 38) !== 0x9b71) invalidWave();
    codec = view.getUint16(start + 24, true);
    channelMask = view.getUint32(start + 20, true);
  }
  const floating = codec === 3;
  if (!(floating ? bitDepth === 32 || bitDepth === 64 : codec === 1 && [8, 16, 24, 32].includes(bitDepth))
      || channels < 1 || channels > WAV_CHANNEL_LIMIT || rate < 1 || rate > WAV_RATE_LIMIT
      || view.getUint16(start + 12, true) !== width * channels
      || view.getUint32(start + 8, true) !== rate * width * channels) invalidWave();
  return { channels, rate, width, floating, channelMask };
}

function readSample(view: DataView, width: number, floating: boolean) {
  if (floating) return width === 4 ? (offset: number) => view.getFloat32(offset, true)
    : (offset: number) => view.getFloat64(offset, true);
  switch (width) {
    case 1: return (offset: number) => (view.getUint8(offset) - 128) / 128;
    case 2: return (offset: number) => view.getInt16(offset, true) / 32768;
    case 3: return (offset: number) => (view.getInt8(offset + 2) * 65536 + view.getUint16(offset, true)) / 8388608;
    default: return (offset: number) => view.getInt32(offset, true) / 2147483648;
  }
}

function readWave(bytes: Uint8Array): Wave {
  if (!hasWavSignature(bytes)) invalidWave();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = view.getUint32(4, true) + 8;
  if (end < 12 || end > bytes.byteLength) invalidWave();
  let spec: WaveFormat | undefined;
  let data: { offset: number; size: number } | undefined;
  let chunks = 0;
  for (let offset = 12; offset < end;) {
    if (++chunks > riffChunkLimit || offset + 8 > end) invalidWave();
    const id = tag(view, offset);
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8;
    offset = start + length + length % 2;
    if (offset > end) invalidWave();
    if (id === 0x666d7420) { // fmt
      if (spec) invalidWave();
      spec = format(view, start, length);
    } else if (id === 0x64617461) { // data
      if (data) invalidWave();
      data = { offset: start, size: length };
    }
  }
  if (!spec || !data) invalidWave();
  const { channels, width, floating } = spec;
  const frameSize = channels * width;
  if (data.size % frameSize !== 0) invalidWave();
  const offset = data.offset;
  const read = readSample(view, width, floating);
  return { ...spec, frames: data.size / frameSize, sample: (frame, channel) => {
    const sample = read(offset + (frame * channels + channel) * width);
    if (!Number.isFinite(sample)) invalidWave();
    return sample;
  } };
}

function readAudio(bytes: Uint8Array, mimeType: string) {
  if (isMp3Type(mimeType)) return decodeMp3(bytes);
  if (isM4aType(mimeType)) return readContainerPcm(bytes);
  return readWave(bytes);
}

export async function audioMetadata(bytes: Uint8Array, mimeType: string) {
  try {
    const source = await readAudio(bytes, mimeType);
    const format = isMp3Type(mimeType) ? 'MP3' : isM4aType(mimeType) ? 'MP4' : 'WAV';
    const { channels, rate, frames } = source;
    return { type: 'audio', format, specification: {
      bitRate: 'bitRate' in source ? source.bitRate : rate * channels * source.width * 8,
      durationSeconds: Math.ceil(frames * 100 / rate) / 100,
      numberOfChannels: channels,
    } } as const;
  } catch {
    return undefined;
  }
}

export async function audioWaveform(bytes: Uint8Array, mimeType: string, peaksPerSecond: number) {
  const wave = await readAudio(bytes, mimeType);
  const count = Math.ceil(wave.frames * peaksPerSecond / wave.rate);
  if (count > waveformPeakLimit) throw new Error('Audio waveform exceeds the peak limit');
  const peaks = new Array<number>(count).fill(0);
  for (let frame = 0; frame < wave.frames; frame++) {
    const index = Math.floor(frame * peaksPerSecond / wave.rate);
    let peak = peaks[index];
    for (let channel = 0; channel < wave.channels; channel++) {
      peak = Math.max(peak, Math.abs(wave.sample(frame, channel)));
    }
    peaks[index] = Math.min(1, peak);
  }
  return { peaks };
}

function writeHeader(view: DataView, channels: number, rate: number, frames: number, mask: number) {
  const extensible = channels > 2;
  const dataStart = extensible ? 68 : 44;
  const frameSize = channels * 2;
  view.setUint32(0, 0x52494646); // RIFF
  view.setUint32(4, view.byteLength - 8, true);
  view.setUint32(8, 0x57415645); // WAVE
  view.setUint32(12, 0x666d7420); // fmt
  view.setUint32(16, extensible ? 40 : 16, true);
  view.setUint16(20, extensible ? 0xfffe : 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * frameSize, true);
  view.setUint16(32, frameSize, true);
  view.setUint16(34, 16, true);
  if (extensible) {
    view.setUint16(36, 22, true);
    view.setUint16(38, 16, true);
    view.setUint32(40, mask, true);
    view.setUint8(44, 1); // PCM subformat GUID
    view.setUint32(50, 0x10008000);
    view.setUint32(54, 0x00aa0038);
    view.setUint16(58, 0x9b71);
  }
  view.setUint32(dataStart - 8, 0x64617461); // data
  view.setUint32(dataStart - 4, frames * frameSize, true);
  return dataStart;
}

function segment(wave: DecodedAudio, operation: AudioOperation): readonly [number, number] {
  if (operation.kind !== 'audioChunk') return [0, wave.frames];
  const frameMilliseconds = BigInt(operation.milliseconds) * BigInt(wave.rate);
  const index = BigInt(operation.index);
  const start = Number(frameMilliseconds * index / 1000n);
  if (start >= wave.frames) throw new Error('Audio chunk is outside the source');
  const end = Math.min(wave.frames, Number(frameMilliseconds * (index + 1n) / 1000n));
  if (start >= end) throw new Error('Audio chunk contains no samples');
  return [start, end];
}

function channelReader(wave: DecodedAudio, operation: AudioOperation, channels: number): DecodedAudio['sample'] {
  if (operation.kind === 'audioChannel') {
    if (operation.index >= wave.channels) throw new Error('Audio channel is outside the source');
    return frame => wave.sample(frame, operation.index);
  }
  if (channels === wave.channels) return wave.sample;
  if (wave.channels === 1 && channels === 2) return frame => wave.sample(frame, 0);
  if (wave.channels === 2 && channels === 1) return frame => (wave.sample(frame, 0) + wave.sample(frame, 1)) / 2;
  throw new Error('Unsupported audio channel layout conversion');
}

function resample(sample: DecodedAudio['sample'], channel: number, position: number, step: number, end: number): number {
  const left = Math.min(end - 1, Math.floor(position));
  if (step === 1) return sample(left, channel);
  if (step < 1) {
    const a = sample(left, channel);
    const b = sample(Math.min(left + 1, end - 1), channel);
    return a + (b - a) * (position - left);
  }
  // Integrate source samples over the output interval when reducing the rate.
  const right = Math.min(end, position + step);
  let sum = 0;
  for (let i = left; i < right; i++) {
    sum += sample(i, channel) * (Math.min(right, i + 1) - Math.max(position, i));
  }
  return sum / (right - position);
}

export async function transformAudio(
  bytes: Uint8Array, mimeType: string, operation: AudioOperation, outputLimit: number,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  return encodeDecodedAudio(await readAudio(bytes, mimeType), operation, outputLimit);
}

export async function encodeDecodedAudio(
  source: DecodedAudio, operation: AudioOperation, outputLimit: number,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const { encoding } = operation;
  const wav = encoding.type === 'wav';
  const rate = (wav ? encoding.sampleRate : undefined) ?? defaultSampleRate;
  const requestedChannels = wav ? encoding.channels : undefined;
  const channels = requestedChannels ?? (operation.kind === 'audioChannel' ? 1 : source.channels);
  if (operation.kind === 'audioChannel' && channels > 2) throw new Error('Unsupported layout for an extracted channel');
  const read = channelReader(source, operation, channels);
  const [start, end] = segment(source, operation);
  const frames = Math.ceil((end - start) * rate / source.rate);
  const step = source.rate / rate;
  const sample = (frame: number, channel: number) => resample(read, channel, start + frame * step, step, end);
  if (!wav) {
    if (channels !== 1 && channels !== 2) throw new Error('Unsupported MP3 output layout');
    const mp3 = await encodeMp3({ rate, channels, frames, sample }, outputLimit);
    return encoding.type === 'ts'
      ? { contentType: TS_MEDIA_TYPE, bytes: await muxMp3AsTransportStream(mp3, outputLimit) }
      : { contentType: MP3_MEDIA_TYPE, bytes: mp3 };
  }

  const headerSize = channels > 2 ? 68 : 44;
  const size = headerSize + frames * channels * 2;
  if (size > outputLimit) throw new Error('WAV exceeded the result limit');
  const result = new Uint8Array(size);
  const view = new DataView(result.buffer);
  let offset = writeHeader(view, channels, rate, frames, source.channelMask);
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      view.setInt16(offset, Math.max(-32768, Math.min(32767, Math.round(sample(frame, channel) * 32768))), true);
      offset += 2;
    }
  }
  return { contentType: WAV_MEDIA_TYPE, bytes: result };
}
