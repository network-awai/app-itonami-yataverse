import type { Raster } from './foundry-media-raster.mts';

export type ImageTone =
  | { kind: 'grayscale' }
  | { kind: 'binarize'; threshold?: number }
  | { kind: 'equalize' }
  | { kind: 'rayleigh'; sigma: number };

function grayscale(source: Raster): Raster {
  const { width, height, channels, data } = source;
  if (channels <= 2) return source;
  const hasAlpha = channels === 4;
  const resultChannels = hasAlpha ? 2 : 1;
  const intensity = data instanceof Uint16Array ? new Uint16Array(width * height * resultChannels)
    : new Uint8Array(width * height * resultChannels);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const index = pixel * channels;
    const result = pixel * resultChannels;
    intensity[result] = Math.round((299 * data[index] + 587 * data[index + 1] + 114 * data[index + 2]) / 1000);
    if (hasAlpha) intensity[result + 1] = data[index + 3];
  }
  return { width, height, channels: resultChannels, data: intensity };
}

function otsuSplit(histogram: Uint32Array, count: number, weightedSum: number) {
  let lowCount = 0;
  let lowSum = 0;
  let variance = -1;
  let threshold = histogram.findIndex(frequency => frequency > 0);
  for (let value = 0; value < 255; value++) {
    lowCount += histogram[value];
    lowSum += value * histogram[value];
    const highCount = count - lowCount;
    if (!lowCount || !highCount) continue;
    const between = lowSum / lowCount - (weightedSum - lowSum) / highCount;
    const score = lowCount * highCount * between * between;
    if (score > variance) {
      variance = score;
      threshold = value + 1;
    }
  }
  return threshold;
}

export function adjustImageTone(source: Raster, operation: ImageTone): Raster {
  const gray = grayscale(source);
  if (operation.kind === 'grayscale') return gray;
  const { width, height, channels } = gray;
  const data = gray.data instanceof Uint16Array
    ? Uint8Array.from(gray.data, sample => Math.round(sample / 257))
    : Uint8Array.from(gray.data);
  const histogram = new Uint32Array(256);
  let count = 0;
  let weightedSum = 0;
  for (let index = 0; index < data.length; index += channels) {
    if (channels === 2 && data[index + 1] === 0) continue;
    histogram[data[index]]++;
    count++;
    weightedSum += data[index];
  }

  const map = Uint8Array.from({ length: 256 }, (_, value) => value);
  if (operation.kind === 'binarize') {
    const threshold = operation.threshold ?? otsuSplit(histogram, count, weightedSum);
    for (let value = 0; value < map.length; value++) map[value] = value < threshold ? 0 : 255;
  } else if (count > 0) {
    const minimum = histogram.find(frequency => frequency > 0)!;
    let cumulative = 0;
    if (count > minimum) {
      for (let value = 0; value < map.length; value++) {
        cumulative += histogram[value];
        const quantile = Math.max(0, (cumulative - minimum) / (count - minimum));
        const level = operation.kind === 'equalize' ? quantile
          : Math.min(1, operation.sigma * Math.sqrt(-2 * Math.log1p(-quantile)));
        map[value] = Math.round(level * 255);
      }
    }
  }
  for (let index = 0; index < data.length; index += channels) data[index] = map[data[index]];
  return { width, height, channels, data };
}
