export const aspectRatios = [
  ['1:1', 'square'],
  ['3:4', 'portrait'],
  ['5:8', 'portrait'],
  ['9:16', 'portrait'],
  ['9:21', 'portrait'],
  ['4:3', 'landscape'],
  ['3:2', 'landscape'],
  ['16:9', 'landscape'],
  ['21:9', 'landscape'],
];
export const megapixelChoices = [
  0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 0.97, 1, 1.2, 1.5, 1.8, 2, 2.2, 2.5, 2.8, 3,
];
export function formDefaults(defaults = {}, fallback = {}) {
  return {
    steps: defaults.steps ?? fallback.steps ?? 6,
    cfg: defaults.cfg ?? fallback.cfg ?? 0,
    sampler: defaults.sampler || fallback.sampler || 'lcm',
  };
}
export function resolutionFor(ratio, megapixels) {
  const [a, b] = ratio.split(':').map(Number);
  if (!(a > 0 && b > 0 && Number.isFinite(megapixels) && megapixels > 0))
    throw new Error('比率とMpxが不正です');
  const width = Math.max(32, Math.round(Math.sqrt((megapixels * 1e6 * a) / b) / 32) * 32);
  const height = Math.max(32, Math.round(Math.sqrt((megapixels * 1e6 * b) / a) / 32) * 32);
  return `${width}x${height}`;
}
export function framesForSeconds(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0)
    throw new Error('秒数は0以上の数値で指定してください');
  const frames = Math.max(5, Math.round(seconds * 24));
  return frames + ((5 - (frames % 17) + 17) % 17);
}
export function nextSeed(seed, mode, random = () => crypto.getRandomValues(new Uint32Array(1))[0]) {
  if (mode === 'increment') return (seed + 1) % 4294967296;
  if (mode === 'decrement') return (seed + 4294967295) % 4294967296;
  if (mode === 'random') return random();
  return seed;
}
export function formatSeconds(seconds) {
  return typeof seconds === 'number' && Number.isFinite(seconds)
    ? `${Math.max(0, seconds).toFixed(1)}秒`
    : '算出中';
}
export function remainingSeconds(elapsed, progress) {
  return progress > 0 && progress < 100 && elapsed >= 0
    ? (elapsed * (100 - progress)) / progress
    : undefined;
}
