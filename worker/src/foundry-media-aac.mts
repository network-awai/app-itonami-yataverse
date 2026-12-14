/// <reference path="./foundry-media-aac.d.ts" />
import { mediaAsset } from './foundry-media-assets.mts';
import { EncodedPacketSink, type InputAudioTrack } from 'mediabunny';
import type { DecodedAudio } from './foundry-media-audio.mts';

const maxDecodedSamples = 4_000_000;
const maxAacPackets = 24_000;
const aacCodecId = 0x15002; // AV_CODEC_ID_AAC in FFmpeg's AVCodecID.
const decodeBatchSize = 16;

async function openDecoder() {
  const [{ default: libav }, { default: create }, { default: wasm }] = await Promise.all([
    import('@moq/libav'),
    import('@moq/libav/wasm-factory'),
    mediaAsset('./foundry-aac-decoder.wasm', () => import('./foundry-aac-decoder.wasm')),
  ]);
  return libav.LibAV({
    noworker: true,
    nothreads: true,
    factory: (options: Record<string, unknown>) => create({
      ...options,
      instantiateWasm(imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance) => void) {
        const instance = new WebAssembly.Instance(wasm, imports);
        receive(instance);
        return instance.exports;
      },
    }),
  });
}

export async function decodeAacTrack(track: InputAudioTrack): Promise<DecodedAudio & { bitRate: number }> {
  const config = await track.getDecoderConfig();
  if (!config) throw new Error('Missing AAC codec configuration');
  const { description, numberOfChannels, sampleRate } = config;
  const extra = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : description === undefined ? undefined : new Uint8Array(description);
  if (extra && extra.byteLength > 1024) throw new Error('AAC codec configuration is too large');

  const decoder = await openDecoder();
  try {
    const [, context, packet, frame] = await decoder.ff_init_decoder('aac', { codecpar: {
      codec_type: decoder.AVMEDIA_TYPE_AUDIO, codec_id: aacCodecId, format: -1,
      channels: numberOfChannels, sample_rate: sampleRate, extradata: extra,
    } });
    const segments: Float32Array[][] = [];
    let frames = 0;
    let channels = 0;
    let rate = 0;
    let channelMask = 0;
    let firstTimestamp: number | undefined;
    let lastEnd = 0;
    let bytes = 0;
    let packetCount = 0;
    let batch: { data: Uint8Array }[] = [];

    const decodeBatch = async (finish: boolean) => {
      for (const output of await decoder.ff_decode_multi(context, packet, frame, batch, finish)) {
        const planes: unknown = output.data;
        if (output.format !== decoder.AV_SAMPLE_FMT_FLTP || !Array.isArray(planes)
            || planes.length === 0 || planes.length > 32 || !planes.every(plane => plane instanceof Float32Array)
            || !output.sample_rate || output.sample_rate > 384_000) {
          throw new Error('Unsupported decoded AAC layout');
        }
        const samples = planes[0].length;
        if (planes.some(plane => plane.length !== samples)
            || (channels && (planes.length !== channels || output.sample_rate !== rate))) {
          throw new Error('AAC sample layout changed midstream');
        }
        if (!channels) {
          channels = planes.length;
          rate = output.sample_rate;
          channelMask = output.channel_layout ?? 0;
        }
        frames += samples;
        if (frames * channels > maxDecodedSamples) throw new Error('AAC exceeds the decoded sample limit');
        segments.push(planes);
      }
      batch = [];
    };

    try {
      for await (const input of new EncodedPacketSink(track).packets()) {
        if (!input.data.byteLength) continue;
        if (++packetCount > maxAacPackets) throw new Error('AAC exceeds the packet limit');
        if (!Number.isFinite(input.timestamp) || !Number.isFinite(input.duration) || input.duration < 0) {
          throw new Error('Invalid AAC packet timing');
        }
        firstTimestamp ??= input.timestamp;
        lastEnd = Math.max(lastEnd, input.timestamp + input.duration);
        bytes += input.data.byteLength;
        batch.push({ data: input.data });
        if (batch.length === decodeBatchSize) await decodeBatch(false);
      }
      await decodeBatch(true);
    } finally {
      await decoder.ff_free_decoder(context, packet, frame);
    }
    if (frames === 0 || firstTimestamp === undefined) throw new Error('No AAC audio samples');

    // MP4 can carry negative preroll and a shortened last packet in its edit list.
    const from = Math.max(0, Math.round(-firstTimestamp * rate));
    const duration = lastEnd - Math.max(0, firstTimestamp);
    const to = duration > 0 ? Math.min(frames, from + Math.round(duration * rate)) : frames;
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) throw new Error('Invalid AAC presentation range');
    const planes = Array.from({ length: channels }, () => new Float32Array(to - from));

    let position = 0;
    for (const segment of segments) {
      const start = Math.max(position, from);
      const end = Math.min(position + segment[0].length, to);
      if (end > start) {
        for (const [channel, plane] of planes.entries()) {
          plane.set(segment[channel].subarray(start - position, end - position), start - from);
        }
      }
      position += segment[0].length;
    }
    return {
      channels, channelMask, rate, frames: to - from,
      bitRate: Math.ceil(bytes * 8 * rate / frames),
      sample: (index, channel) => {
        const sample = planes[channel][index];
        if (!Number.isFinite(sample)) throw new Error('Invalid decoded AAC sample');
        return sample;
      },
    };
  } finally {
    decoder.terminate();
  }
}
