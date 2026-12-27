/** Oldest 60% to train, next 20% to calibrate and pick thresholds, newest 20% to test. */
export function splitByTime<T>(examples: readonly T[], createdAt: (example: T) => string): { train: T[]; calibration: T[]; test: T[] } {
  const sorted = [...examples].sort((a, b) => createdAt(a).localeCompare(createdAt(b)));
  const a = Math.floor(sorted.length * 0.6);
  const b = Math.floor(sorted.length * 0.8);
  return { train: sorted.slice(0, a), calibration: sorted.slice(a, b), test: sorted.slice(b) };
}
