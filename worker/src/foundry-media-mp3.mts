/// <reference path="./foundry-media-mp3.d.ts" />
import { mediaAsset } from './foundry-media-assets.mts';
import type { MPEGDecoder } from 'mpg123-decoder';

export const MP3_MEDIA_TYPE = 'audio/mpeg';
const mpeg1BitRates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const mpeg2BitRates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const sampleRates = [44100, 48000, 32000];
const decodedSampleLimit = 8_000_000;
const encodeBlockFrames = 4608;

export type Mp3Pcm = {
  channels: 1 | 2;
  frames: number;
  rate: number;
  sample(frame: number, channel: number): number;
};

type Mp3Header = { rate: number; length: number; frames: number; channels: 1 | 2 };

export function isMp3Type(mimeType: string) {
  return [MP3_MEDIA_TYPE, 'audio/mp3', 'audio/x-mp3'].includes(mimeType.toLowerCase().split(';', 1)[0].trim());
}

function frameHeader(bytes: Uint8Array, offset: number): Mp3Header | undefined {
  if (offset + 4 > bytes.length || bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe6) !== 0xe2) return;
  const version = (bytes[offset + 1] >> 3) & 3;
  const rateIndex = (bytes[offset + 2] >> 2) & 3;
  const bitRateIndex = bytes[offset + 2] >> 4;
  if (version === 1 || rateIndex === 3 || bitRateIndex === 0 || bitRateIndex === 15) return;
  const mpeg1 = version === 3;
  const bitrate = (mpeg1 ? mpeg1BitRates : mpeg2BitRates)[bitRateIndex];
  const rate = sampleRates[rateIndex] / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const frames = mpeg1 ? 1152 : 576;
  const length = Math.floor(125 * frames * bitrate / rate) + ((bytes[offset + 2] >> 1) & 1);
  return { rate, length, frames, channels: bytes[offset + 3] >> 6 === 3 ? 1 : 2 };
}

function startsWith(bytes: Uint8Array, offset: number, a: number, b: number, c: number) {
  return bytes[offset] === a && bytes[offset + 1] === b && bytes[offset + 2] === c;
}

function audioStart(bytes: Uint8Array): number {
  if (!startsWith(bytes, 0, 0x49, 0x44, 0x33)) return 0; // ID3v2
  if (bytes.length < 10 || bytes[3] < 2 || bytes[3] > 4 || bytes.subarray(6, 10).some(byte => byte > 127)) return bytes.length;
  let size = 0;
  for (let index = 6; index < 10; index++) size = size * 128 + bytes[index];
  return 10 + size + (bytes[3] === 4 && (bytes[5] & 0x10) ? 10 : 0);
}

function audioEnd(bytes: Uint8Array): number {
  const tag = bytes.length - 128;
  return tag > 0 && startsWith(bytes, tag, 0x54, 0x41, 0x47) ? tag : bytes.length; // ID3v1
}

export function hasMp3Signature(bytes: Uint8Array): boolean {
  const offset = audioStart(bytes);
  const first = frameHeader(bytes, offset);
  if (!first) return false;
  const next = offset + first.length;
  const end = audioEnd(bytes);
  if (next === end) return true;
  const second = frameHeader(bytes, next);
  return Boolean(second && second.rate === first.rate && second.channels === first.channels && next + second.length <= end);
}

function inspectFrames(bytes: Uint8Array) {
  const start = audioStart(bytes);
  const end = audioEnd(bytes);
  const first = frameHeader(bytes, start);
  if (!first || end <= start) throw new Error('Invalid MP3');
  let frames = 0;
  for (let offset = start; offset < end;) {
    const header = frameHeader(bytes, offset);
    if (!header || header.rate !== first.rate || header.channels !== first.channels || offset + header.length > end) {
      throw new Error('Invalid or mixed-format MP3 frame');
    }
    frames += header.frames;
    if (frames * first.channels > decodedSampleLimit) throw new Error('MP3 exceeds the decoded sample limit');
    offset += header.length;
  }
  return { ...first, start, end, frames };
}

export async function decodeMp3(bytes: Uint8Array): Promise<Mp3Pcm & { bitRate: number; channelMask: 0 }> {
  const source = inspectFrames(bytes);
  const [{ MPEGDecoder: Decoder }, { default: module }] = await Promise.all([
    import('mpg123-decoder'),
    // Extracted verbatim from mpg123-decoder@1.0.3 during packaging.
    mediaAsset('./foundry-mpg123.wasm', () => import('./foundry-mpg123.wasm')),
  ]);
  // mpg123-decoder normally compiles its compressed asset at runtime. Workerd
  // supplies a compiled module and the library creates fresh decoder state.
  (Decoder as typeof MPEGDecoder & { module: WebAssembly.Module }).module = module;
  const decoder = new Decoder();
  await decoder.ready;
  try {
    const { sampleRate, samplesDecoded, errors, channelData } = decoder.decode(bytes.subarray(source.start, source.end));
    if (errors.length > 0 || sampleRate !== source.rate || samplesDecoded === 0 || samplesDecoded > source.frames
        || channelData[0]?.length !== samplesDecoded || channelData[source.channels - 1]?.length !== samplesDecoded) {
      throw new Error('Could not decode MP3 samples');
    }
    return {
      rate: sampleRate, frames: samplesDecoded, channels: source.channels, channelMask: 0,
      bitRate: Math.ceil((source.end - source.start) * 8 * source.rate / source.frames),
      sample: (frame, channel) => channelData[channel][frame],
    };
  } finally {
    decoder.free();
  }
}

export async function encodeMp3(pcm: Mp3Pcm, outputLimit: number): Promise<Uint8Array> {
  const { channels, frames, rate } = pcm;
  if (frames === 0 || frames * channels > decodedSampleLimit || frames / rate * 16000 > outputLimit) {
    throw new Error('MP3 input exceeds the encoding limit or contains no samples');
  }
  const [{ createEncoder }, { default: module }] = await Promise.all([
    import('wasm-media-encoders/esnext'),
    mediaAsset('./foundry-mp3-encoder.wasm', () => import('./foundry-mp3-encoder.wasm')),
  ]);
  const converter = await createEncoder(MP3_MEDIA_TYPE, module);
  converter.configure({ sampleRate: rate, channels, bitrate: 128 });
  let size = 0;
  const segments: Uint8Array[] = [];
  const add = (bytes: Uint8Array) => {
    size += bytes.byteLength;
    if (size > outputLimit) throw new Error('MP3 exceeded the result limit');
    if (bytes.byteLength > 0) segments.push(Uint8Array.from(bytes));
  };
  const buffers = Array.from({ length: channels }, () => new Float32Array(encodeBlockFrames));
  try {
    for (let start = 0; start < frames; start += encodeBlockFrames) {
      const count = Math.min(encodeBlockFrames, frames - start);
      for (const [channel, buffer] of buffers.entries()) {
        for (let i = 0; i < count; i++) buffer[i] = Math.max(-1, Math.min(1, pcm.sample(start + i, channel)));
      }
      add(converter.encode(buffers.map(buffer => buffer.subarray(0, count))));
    }
  } catch (error) {
    converter.finalize();
    throw error;
  }
  add(converter.finalize());
  const result = new Uint8Array(size);
  let offset = 0;
  for (const bytes of segments) {
    result.set(bytes, offset);
    offset += bytes.byteLength;
  }
  if (!hasMp3Signature(result)) throw new Error('MP3 encoder did not produce valid frames');
  return result;
}
