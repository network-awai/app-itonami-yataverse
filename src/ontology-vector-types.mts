export const MAX_VECTOR_DIMENSION = 2048;
export const MAX_VECTOR_NEIGHBORS = 500;
const MAX_FLOAT32 = 3.4028234663852886e38;

export type VectorMetric = 'COSINE_SIMILARITY' | 'DOT_PRODUCT' | 'EUCLIDEAN_DISTANCE';

export function vectorMetric(value: unknown): value is VectorMetric {
  return value === 'COSINE_SIMILARITY' || value === 'DOT_PRODUCT' || value === 'EUCLIDEAN_DISTANCE';
}

export function vectorDimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_VECTOR_DIMENSION;
}

export function vectorValues(value: unknown, dimension?: number): value is number[] {
  if (!Array.isArray(value) || !vectorDimension(value.length) || (dimension !== undefined && value.length !== dimension)) return false;
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== 'number' || !Number.isFinite(item) || Math.abs(item) > MAX_FLOAT32) return false;
  }
  return true;
}
