// Coordinates in a 300 × 300 square, independent of the screen's pixel density.
export type Point = { x: number; y: number };
export const points = Array.from({ length: 9 }, (_, i) => ({
  x: 50 + (i % 3) * 100,
  y: 50 + Math.floor(i / 3) * 100,
}));

// Check the whole segment so fast swipes still select intervening dots.
export function tracePattern(pattern: string, from: Point, to: Point) {
  const dx = to.x - from.x,
    dy = to.y - from.y;
  const length = dx * dx + dy * dy;
  const hits: { index: number; t: number }[] = [];
  points.forEach(({ x, y }, index) => {
    if (pattern.includes(String(index))) return;
    const projection = ((x - from.x) * dx + (y - from.y) * dy) / (length || 1);
    const t = Math.min(1, Math.max(0, projection));
    if (Math.hypot(x - from.x - dx * t, y - from.y - dy * t) <= 28)
      hits.push({ index, t });
  });
  for (const { index } of hits.sort((a, b) => a.t - b.t)) {
    if (pattern.includes(String(index))) continue;
    if (pattern) {
      const last = points[Number(pattern.at(-1))],
        next = points[index];
      const mid = points.findIndex(
        (p) => p.x * 2 === last.x + next.x && p.y * 2 === last.y + next.y,
      );
      if (mid >= 0 && !pattern.includes(String(mid))) pattern += mid;
    }
    pattern += index;
  }
  return pattern;
}
