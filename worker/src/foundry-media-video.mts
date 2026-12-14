/// <reference path="./foundry-media-video.d.ts" />
import { mediaAsset } from './foundry-media-assets.mts';
import type { LibAV as Decoder, LibAVWrapper } from '@libav.js/variant-mediarecorder-transcoder';
import { BufferSource, EncodedPacket, EncodedPacketSink, Input, type InputVideoTrack } from 'mediabunny';
import { mediaVideoFormats } from './foundry-media-containers.mts';
import { checkRasterSize, encodeRaster, MAX_RASTER_PIXELS, rasterSize, type Raster } from './foundry-media-raster.mts';

type VideoFrameOptions = {
  timestamp: number;
  width?: number;
  height?: number;
  encoding?: 'png' | 'tiff';
};
const maxDecodePackets = 2400;
const microseconds = 1_000_000;
const packetPaddingBytes = 64; // AV_INPUT_BUFFER_PADDING_SIZE.
const bilinearScaling = 2; // SWS_BILINEAR.

async function openDecoder() {
  const [{ default: libav }, { default: create }, { default: wasm }] = await Promise.all([
    import('@libav.js/variant-mediarecorder-transcoder'),
    import('@libav.js/variant-mediarecorder-transcoder/dist/libav-4.10.6.1.1-mediarecorder-transcoder.wasm.js'),
    mediaAsset('./foundry-video-decoder.wasm', () => import('./foundry-video-decoder.wasm')),
  ]);
  type Factory = (options: Record<string, unknown>) => Promise<unknown>;
  // The legacy libav.js factory normally loads a WASM URL. Use the bundled
  // module and supply an instance before its filesystem or fetch fallback.
  const runtime = libav as unknown as LibAVWrapper & { LibAVFactory: Factory };
  runtime.LibAVFactory = (options = {}) => create({
    ...options,
    print() {},
    printErr() {},
    instantiateWasm(imports: WebAssembly.Imports, loaded: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) {
      const instance = new WebAssembly.Instance(wasm, imports);
      loaded(instance, wasm);
      return instance.exports;
    },
  });
  return runtime.LibAV({ noworker: true, nothreads: true, nosimd: true });
}

async function initVideo(decoder: Decoder, track: InputVideoTrack) {
  const codec = await track.getCodec();
  if (codec !== 'avc' && codec !== 'vp8') throw new Error('Unsupported video frame codec');
  const config = await track.getDecoderConfig();
  if (!config) throw new Error('Missing video codec configuration');
  const width = await track.getCodedWidth();
  const height = await track.getCodedHeight();
  checkRasterSize(width, height);
  const description = config.description;
  const bytes = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : description === undefined ? undefined : new Uint8Array(description);
  if (bytes && bytes.byteLength > 65536) throw new Error('Video codec configuration is too large');

  const par = await decoder.avcodec_parameters_alloc();
  if (!par) throw new Error('Could not allocate video decoder parameters');
  try {
    await decoder.AVCodecParameters_codec_type_s(par, decoder.AVMEDIA_TYPE_VIDEO);
    await decoder.AVCodecParameters_codec_id_s(par, codec === 'avc' ? 27 : 139); // AV_CODEC_ID_H264, AV_CODEC_ID_VP8.
    await decoder.AVCodecParameters_width_s(par, width);
    await decoder.AVCodecParameters_height_s(par, height);
    if (bytes?.byteLength) {
      const padded = new Uint8Array(bytes.byteLength + packetPaddingBytes);
      padded.set(bytes);
      const pointer = await decoder.malloc(padded.byteLength);
      if (!pointer) throw new Error('Could not allocate video codec configuration');
      await decoder.AVCodecParameters_extradata_s(par, pointer);
      await decoder.AVCodecParameters_extradata_size_s(par, bytes.byteLength);
      await decoder.copyin_u8(pointer, padded);
    }
    const [, context, packet, frame] = await decoder.ff_init_decoder(codec === 'avc' ? 'h264' : 'libvpx', par);
    if (await decoder.av_opt_set(context, 'max_pixels', String(MAX_RASTER_PIXELS), 0) < 0) {
      await decoder.ff_free_decoder(context, packet, frame);
      throw new Error('Could not set the video decoder pixel limit');
    }
    return { context, packet, frame };
  } finally {
    await decoder.avcodec_parameters_free_js(par);
  }
}

async function rasterizeFrame(decoder: Decoder, frame: number, options: { width?: number; height?: number }): Promise<Raster<Uint8Array>> {
  const [sourceWidth, sourceHeight, format] = await Promise.all([
    decoder.AVFrame_width(frame), decoder.AVFrame_height(frame), decoder.AVFrame_format(frame),
  ]);
  checkRasterSize(sourceWidth, sourceHeight);
  const { width, height } = rasterSize(sourceWidth, sourceHeight, options);

  const output = await decoder.av_frame_alloc();
  if (!output) throw new Error('Could not allocate video frame');
  let scaler = 0;
  try {
    scaler = await decoder.sws_getContext(sourceWidth, sourceHeight, format, width, height,
      decoder.AV_PIX_FMT_RGB24, bilinearScaling, 0, 0, 0);
    if (!scaler) throw new Error('Could not initialize video frame scaling');
    await decoder.AVFrame_format_s(output, decoder.AV_PIX_FMT_RGB24);
    await decoder.AVFrame_width_s(output, width);
    await decoder.AVFrame_height_s(output, height);
    if (await decoder.sws_scale_frame(scaler, output, frame) < 0) throw new Error('Could not scale video frame');
    const data = new Uint8Array(width * height * 3);
    const address = await decoder.AVFrame_data_a(output, 0);
    const stride = await decoder.AVFrame_linesize_a(output, 0);
    const rowBytes = width * 3;
    if (!address || stride < rowBytes) throw new Error('Invalid video frame buffer');
    const pixels = await decoder.copyout_u8(address, stride * height);
    for (let row = 0; row < height; row++) {
      data.set(pixels.subarray(row * stride, row * stride + rowBytes), row * rowBytes);
    }
    return { width, height, channels: 3, data };
  } finally {
    if (scaler) await decoder.sws_freeContext(scaler);
    await decoder.av_frame_free_js(output);
  }
}

function framePts(timestamp: number): number {
  const pts = Math.round(timestamp * microseconds);
  if (!Number.isSafeInteger(pts)) throw new Error('Video timestamp is out of range');
  return pts;
}

async function scanDecodedFrames(
  track: InputVideoTrack, packets: ReturnType<EncodedPacketSink['packets']>,
  visit: (decoder: Decoder, frame: number, pts: number) => Promise<boolean>,
  finish?: (decoder: Decoder) => Promise<void>,
) {
  const decoder = await openDecoder();
  try {
    const { context, packet, frame } = await initVideo(decoder, track);
    const consume = async (frames: number[]) => {
      try {
        for (const decoded of frames) {
          const pts = decoder.i64tof64(await decoder.AVFrame_pts(decoded), await decoder.AVFrame_ptshi(decoded));
          if (await visit(decoder, decoded, pts)) return true;
        }
        return false;
      } finally {
        for (const decoded of frames) await decoder.av_frame_free_js(decoded);
      }
    };
    try {
      let count = 0;
      for await (const encoded of packets) {
        if (++count > maxDecodePackets) throw new Error('Video frame decoding exceeded the packet limit');
        const [pts, ptshi] = decoder.f64toi64(framePts(encoded.timestamp));
        if (await consume(await decoder.ff_decode_multi(context, packet, frame,
          [{ data: encoded.data, pts, ptshi }], { copyoutFrame: 'ptr' }))) return;
      }
      await consume(await decoder.ff_decode_multi(context, packet, frame, [], { fin: true, copyoutFrame: 'ptr' }));
      await finish?.(decoder);
    } finally {
      await decoder.ff_free_decoder(context, packet, frame);
    }
  } finally {
    decoder.terminate();
  }
}

async function withVideoTrack<T>(bytes: Uint8Array, transform: (track: InputVideoTrack) => Promise<T>): Promise<T> {
  const input = new Input({ source: new BufferSource(bytes), formats: mediaVideoFormats });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('Media container has no video track');
    return await transform(track);
  } finally {
    input.dispose();
  }
}

export function extractVideoFrame(bytes: Uint8Array, options: VideoFrameOptions) {
  return withVideoTrack(bytes, async track => {
    const start = await track.getFirstTimestampOrNull();
    if (start === null) throw new Error('Video has no frames');
    const timestamp = Math.max(0, start) + options.timestamp;
    framePts(timestamp);
    const sink = new EncodedPacketSink(track);
    const chosen = await sink.getPacket(timestamp);
    if (!chosen || (chosen.duration > 0 && timestamp >= chosen.timestamp + chosen.duration)) {
      throw new Error('Timestamp is outside the video');
    }
    const first = await sink.getKeyPacket(chosen.timestamp, { verifyKeyPackets: true });
    if (!first) throw new Error('Video has no starting key frame');

    const target = framePts(chosen.timestamp);
    let output: Uint8Array<ArrayBuffer> | undefined;
    await scanDecodedFrames(track, sink.packets(first), async (decoder, frame, pts) => {
      if (pts !== target) return false;
      output = encodeRaster(await rasterizeFrame(decoder, frame, options), options.encoding ?? 'png');
      return true;
    });
    if (!output) throw new Error('Could not decode the requested video frame');
    return output;
  });
}

export const sceneThresholds = { MORE_SENSITIVE: 0.18, STANDARD: 0.30, LESS_SENSITIVE: 0.46 } as const;
export type VideoSceneSensitivity = keyof typeof sceneThresholds;
type SceneFrame = { timestamp: number; sceneScore: number };

export function detectVideoScenes(
  bytes: Uint8Array, sensitivity: VideoSceneSensitivity,
  onScene?: (scene: SceneFrame, rasterize: () => Promise<Raster>) => Promise<void>,
) {
  return withVideoTrack(bytes, async track => {
    const start = await track.getFirstTimestampOrNull();
    if (start === null) throw new Error('Video has no frames');
    const startPts = framePts(Math.max(0, start));
    const frames: SceneFrame[] = [];
    let previous: Uint8Array | undefined;
    let previousPts = -Infinity;
    await scanDecodedFrames(track, new EncodedPacketSink(track).packets(), async (decoder, frame, pts) => {
      if (!Number.isSafeInteger(pts) || pts < startPts) return false;
      if (pts < previousPts) throw new Error('Decoded video timestamps are out of order');
      previousPts = pts;
      // A fixed-size RGB raster limits comparison cost and includes chroma changes.
      const { data } = await rasterizeFrame(decoder, frame, { width: 48, height: 48 });
      if (previous) {
        let difference = 0;
        for (let index = 0; index < data.length; index++) {
          difference += Math.abs(data[index] - previous[index]);
        }
        const sceneScore = difference / (255 * data.length);
        if (sceneScore >= sceneThresholds[sensitivity]) {
          const scene = { timestamp: (pts - startPts) / microseconds, sceneScore };
          await onScene?.(scene, () => rasterizeFrame(decoder, frame, {}));
          frames.push(scene);
        }
      }
      previous = data;
      return false;
    });
    if (!previous) throw new Error('Could not decode any video frames');
    return { frames };
  });
}

// For a cut inside a predicted GOP, decode from the preceding key frame and
// encode only the pictures that intersect the selected interval.
export async function encodeVp8Chunk(track: InputVideoTrack, start: number, end: number, byteLimit: number) {
  const sink = new EncodedPacketSink(track);
  const chosen = await sink.getPacket(start) ?? await sink.getFirstPacket();
  const key = chosen && (await sink.getKeyPacket(chosen.timestamp, { verifyKeyPackets: true })
    ?? await sink.getFirstKeyPacket({ verifyKeyPackets: true }));
  const trackEnd = await track.computeDuration();
  if (!chosen || !key || trackEnd <= start) throw new Error('Video chunk is out of range');
  const from = framePts(start);
  const to = framePts(Math.min(end, trackEnd));
  const firstPicture = chosen.timestamp + chosen.duration > start ? framePts(chosen.timestamp) : from;
  const width = await track.getCodedWidth();
  const height = await track.getCodedHeight();
  checkRasterSize(width, height, 1280 * 720);
  const [rotation, flip, displayWidth, displayHeight] = await Promise.all([
    track.getRotation(), track.getFlip(), track.getSquarePixelWidth(), track.getSquarePixelHeight(),
  ]);
  if (rotation !== 0 || flip || displayWidth !== width || displayHeight !== height || width % 2 || height % 2) {
    throw new Error('Unsupported VP8 chunk geometry');
  }

  const encoded: { data: Uint8Array; pts: number; key: boolean }[] = [];
  let encodedBytes = 0;
  let encoder: Awaited<ReturnType<Decoder['ff_init_encoder']>> | undefined;
  let lastTimestamp = -Infinity;
  let frameCount = 0;
  await scanDecodedFrames(track, sink.packets(key), async (decoder, picture, pts) => {
    if (pts >= to) {
      await flushVp8(decoder);
      return true;
    }
    if (pts < firstPicture) return false;
    if (await decoder.AVFrame_format(picture) !== decoder.AV_PIX_FMT_YUV420P
        || await decoder.AVFrame_width(picture) !== width || await decoder.AVFrame_height(picture) !== height) {
      throw new Error('Unsupported VP8 chunk pixel format or dimensions');
    }
    const timestamp = Math.max(from, pts) - from;
    if (timestamp <= lastTimestamp) throw new Error('Video chunk timestamps are not increasing');
    lastTimestamp = timestamp;
    // Limit total pixel processing and isolate memory before opening libvpx.
    if (++frameCount * width * height > 180_000_000) throw new Error('Video chunk exceeded the encoding limit');
    if (!encoder) {
      encoder = await decoder.ff_init_encoder('libvpx', {
        ctx: { width, height, pix_fmt: decoder.AV_PIX_FMT_YUV420P, gop_size: 120, bit_rate: 1_800_000 },
        time_base: [1, microseconds],
        options: { deadline: 'realtime', 'cpu-used': '8', 'lag-in-frames': '0' },
      });
    }
    const [, context, frame, packet] = encoder;
    const [lo, hi] = decoder.f64toi64(timestamp);
    // ff_encode_multi takes ownership of pointer inputs. Keep the decoder's
    // frame for scanDecodedFrames to release.
    const encoderPicture = await decoder.av_frame_clone(picture, 0);
    if (!encoderPicture) throw new Error('Could not reference the decoded video frame');
    await decoder.AVFrame_pts_s(encoderPicture, lo);
    await decoder.AVFrame_ptshi_s(encoderPicture, hi);
    await decoder.AVFrame_pict_type_s(encoderPicture, 0);
    appendPackets(decoder, await decoder.ff_encode_multi(context, frame, packet, [encoderPicture]));
    return false;
  }, flushVp8);
  if (!encoded.length || !encoded[0].key) throw new Error('Video chunk has no independent frame');
  const packets = encoded.map(({ data, pts, key: independent }, index) => {
    const next = encoded[index + 1]?.pts ?? to - from;
    if (next <= pts) throw new Error('Invalid encoded video chunk timing');
    return new EncodedPacket(data, independent ? 'key' : 'delta', pts / microseconds, (next - pts) / microseconds);
  });
  return { packets, decoderConfig: { codec: 'vp8', codedWidth: width, codedHeight: height } };

  function appendPackets(decoder: Decoder, packets: Awaited<ReturnType<Decoder['ff_encode_multi']>>) {
    for (const packet of packets) {
      const data = packet.data;
      encodedBytes += data.byteLength;
      if (encodedBytes > byteLimit) throw new Error('Encoded video chunk exceeded the result limit');
      encoded.push({ data, pts: decoder.i64tof64(packet.pts ?? 0, packet.ptshi ?? 0), key: ((packet.flags ?? 0) & 1) !== 0 });
    }
  }

  async function flushVp8(decoder: Decoder) {
    if (!encoder) return;
    const [, context, frame, packet] = encoder;
    encoder = undefined;
    try {
      appendPackets(decoder, await decoder.ff_encode_multi(context, frame, packet, [], true));
    } finally {
      await decoder.ff_free_encoder(context, frame, packet);
    }
  }
}
