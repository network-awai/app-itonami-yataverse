import {
  BufferSource, Conversion, EncodedPacketSink, EncodedVideoPacketSource, Input, MkvOutputFormat, MovOutputFormat, Mp4OutputFormat,
  MpegTsOutputFormat, Output, StreamTarget, type InputVideoTrack,
} from 'mediabunny';
import { mediaVideoFormats } from './foundry-media-containers.mts';
import { encodeVp8Chunk } from './foundry-media-video.mts';

const formats = {
  mp4: () => new Mp4OutputFormat({ fastStart: false }),
  mov: () => new MovOutputFormat({ fastStart: false }),
  mkv: () => new MkvOutputFormat(),
  ts: () => new MpegTsOutputFormat({ timestampOffset: 1 }),
} as const;

export type VideoContainerFormat = keyof typeof formats;
export type VideoChunk = { milliseconds: number; index: number };

export function isVideoContainerFormat(value: unknown): value is VideoContainerFormat {
  return typeof value === 'string' && Object.hasOwn(formats, value);
}

const maxChunkPackets = 24_000;
const roundingTolerance = 0.000001;

// A copy is only safe when the displayed interval starts at an independent frame
// and can stop at the first packet past the end in decode order.
async function copyableVideoChunkStart(track: InputVideoTrack, start: number, end: number) {
  const sink = new EncodedPacketSink(track);
  const options = { verifyKeyPackets: true };
  const key = await sink.getKeyPacket(start + roundingTolerance, options);
  if (!key || Math.abs(key.timestamp - start) > roundingTolerance) {
    return undefined;
  }

  let count = 0;
  let reachedEnd = false;
  for await (const packet of sink.packets(key, undefined, options)) {
    if (++count > maxChunkPackets) throw new Error('Video chunk exceeded the packet limit');
    if (packet.timestamp >= end) reachedEnd = true;
    else if (reachedEnd || packet.timestamp < start - roundingTolerance) {
      return undefined;
    }
  }
  return key.timestamp;
}

export async function convertVideoContainer(
  bytes: Uint8Array, encoding: VideoContainerFormat, limit: number, chunk?: VideoChunk,
) {
  const input = new Input({ source: new BufferSource(bytes), formats: mediaVideoFormats });
  const format = formats[encoding]();
  const targetBytes = new Uint8Array(limit);
  let length = 0;
  const target = new StreamTarget(new WritableStream({
    write({ data, position }) {
      const end = position + data.byteLength;
      if (end > limit) throw new Error('Video container exceeded the result limit');
      targetBytes.set(data, position);
      length = Math.max(length, end);
    },
  }));
  const output = new Output({ target, format });
  try {
    const videos = await input.getVideoTracks();
    if (videos.length === 0) throw new Error('Media container has no video track');
    let trim: { start: number; end: number } | undefined;
    let reencode = false;
    if (chunk) {
      const duration = chunk.milliseconds / 1000;
      const start = Math.max(0, await input.getFirstTimestamp()) + chunk.index * duration;
      const end = start + duration;
      if (!Number.isFinite(end) || end <= start) throw new Error('Video chunk is out of range');
      const starts = await Promise.all(videos.map(video => copyableVideoChunkStart(video, start, end)));
      const [first] = starts;
      reencode = first === undefined || starts.some(time => time !== first);
      trim = { start: reencode ? start : (first ?? start), end };
    }

    if (trim && reencode) {
      if (encoding !== 'mkv' || videos.length !== 1) throw new Error('The selected chunk needs a different video encoder');
      const { packets, decoderConfig } = await encodeVp8Chunk(videos[0], trim.start, trim.end, limit);
      const videoSource = new EncodedVideoPacketSource('vp8');
      output.addVideoTrack(videoSource);
      output.setMetadataTags(await input.getMetadataTags());
      const audio = await Conversion.init({
        input, output, trim, composable: true, video: { discard: true },
        copy: { mode: 'forced', boundaryPolicy: 'shrink' }, showWarnings: false,
      });
      if (audio.discardedTracks.some(track => track.reason !== 'discarded_by_user')) {
        throw new Error('The selected container cannot retain all source audio tracks');
      }
      const writeVideo = async () => {
        for (const packet of packets) await videoSource.add(packet, { decoderConfig });
        videoSource.close();
      };
      await output.start();
      await Promise.all([audio.execute(), writeVideo()]);
      await output.finalize();
    } else {
      const conversion = await Conversion.init({
        input, output, trim, copy: { mode: 'forced', boundaryPolicy: chunk ? 'shrink' : 'expand' }, showWarnings: false,
      });
      if (!conversion.isValid || conversion.discardedTracks.length > 0
          || videos.some(track => !conversion.utilizedTracks.includes(track))) {
        throw new Error('The selected container cannot retain all source tracks');
      }
      await conversion.execute();
    }
    if (length === 0) throw new Error('Media conversion produced no output');
    return { bytes: targetBytes.subarray(0, length), contentType: format.mimeType.toLowerCase() };
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    input.dispose();
  }
}
