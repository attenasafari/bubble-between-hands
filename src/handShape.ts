import { clamp, dist } from "./math.ts";
import type { HandPointer, Landmark } from "./types.ts";

export const PALM_IDS = [0, 5, 9, 13, 17];
export const TIP_IDS = [4, 8, 12, 16, 20];
export const BASE_IDS = [1, 5, 9, 13, 17];

export function palmCenter(landmarks: Landmark[]): { x: number; y: number } {
  const wrist = landmarks[0];
  let x = wrist.x * 0.18;
  let y = wrist.y * 0.18;
  for (const id of [5, 9, 13, 17]) {
    x += landmarks[id].x * 0.205;
    y += landmarks[id].y * 0.205;
  }
  return { x, y };
}

export function palmSize(landmarks: Landmark[]): number {
  const wristReach = dist(landmarks[0], landmarks[9]);
  const palmWidth = dist(landmarks[5], landmarks[17]);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of landmarks) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  const box = Math.hypot(maxX - minX, maxY - minY);
  return Math.max(22, wristReach, palmWidth * 0.92, box * 0.36);
}

export function measureOpenness(landmarks: Landmark[]): number {
  const palm = palmCenter(landmarks);
  const size = palmSize(landmarks);
  let reach = 0;
  for (const id of TIP_IDS) {
    reach += dist(landmarks[id], palm);
  }
  reach /= TIP_IDS.length * size;

  const spread =
    (dist(landmarks[4], landmarks[8]) +
      dist(landmarks[8], landmarks[12]) +
      dist(landmarks[12], landmarks[16]) +
      dist(landmarks[16], landmarks[20])) /
    (4 * size);

  const openReach = clamp((reach - 0.72) / 1.05, 0, 1);
  const openSpread = clamp((spread - 0.28) / 0.72, 0, 1);
  return clamp(openReach * 0.68 + openSpread * 0.32, 0, 1);
}

export function facingContacts(
  hand: HandPointer,
  toward: { x: number; y: number },
): Landmark[] {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
  const dirX = toward.x - hand.x;
  const dirY = toward.y - hand.y;
  const len = Math.hypot(dirX, dirY) || 1;
  const nx = dirX / len;
  const ny = dirY / len;
  const scored: { point: Landmark; score: number; proj: number; id: number }[] = [];
  for (const id of ids) {
    const point = hand.landmarks[id];
    const proj = (point.x - hand.x) * nx + (point.y - hand.y) * ny;
    if (len > hand.span * 0.28 && proj < -hand.span * 0.02) continue;
    const closeness = dist(point, toward);
    const palmPad = id === 5 || id === 9 || id === 13 || id === 17 ? -hand.span * 0.4 : 0;
    const fingerPad = id === 4 || id === 8 || id === 12 || id === 16 || id === 20 ? -hand.span * 0.48 : 0;
    const knuckle = id === 6 || id === 7 || id === 10 || id === 11 || id === 14 || id === 15 || id === 18 || id === 19 ? -hand.span * 0.16 : 0;
    const wristPenalty = id <= 2 ? hand.span * 0.7 : 0;
    scored.push({
      point,
      proj,
      id,
      score: closeness * 0.62 - proj * 1.55 + palmPad + fingerPad + knuckle + wristPenalty,
    });
  }
  if (scored.length === 0) return [{ x: hand.x, y: hand.y }];
  scored.sort((a, b) => a.score - b.score);
  const picked: Landmark[] = [];
  const bands = [
    scored.filter((item) => item.point.y < hand.y - hand.span * 0.06),
    scored.filter((item) => Math.abs(item.point.y - hand.y) <= hand.span * 0.28),
    scored.filter((item) => item.point.y > hand.y + hand.span * 0.06),
  ];
  for (const band of bands) {
    const best = band[0];
    if (!best) continue;
    if (picked.some((kept) => dist(kept, best.point) < hand.span * 0.08)) continue;
    picked.push({ x: best.point.x, y: best.point.y });
  }
  for (const item of scored) {
    if (picked.length >= 6) break;
    if (picked.some((kept) => dist(kept, item.point) < hand.span * 0.08)) continue;
    picked.push({ x: item.point.x, y: item.point.y });
  }
  const palmPad = hand.landmarks[9] ?? { x: hand.x, y: hand.y };
  if (!picked.some((kept) => dist(kept, palmPad) < hand.span * 0.1)) {
    picked.push({ x: palmPad.x, y: palmPad.y });
  }
  if (picked.length === 0) return [{ x: hand.x, y: hand.y }];
  picked.sort((a, b) => a.y - b.y);
  return picked.slice(0, 6);
}

export function handInsideFrame(
  hand: HandPointer,
  width: number,
  height: number,
  margin = 2,
): boolean {
  if (!hand.present) return false;
  const slack = Math.max(margin, hand.span * 0.18, 12);
  if (hand.x < -slack || hand.y < -slack || hand.x > width + slack || hand.y > height + slack) {
    return false;
  }
  let inside = 0;
  for (const point of hand.landmarks) {
    if (point.x >= -40 && point.y >= -40 && point.x <= width + 40 && point.y <= height + 40) inside += 1;
  }
  return inside >= 8;
}

export function contactCentroid(points: Landmark[]): Landmark {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  const n = Math.max(1, points.length);
  return { x: x / n, y: y / n };
}

export function fillDemoLandmarks(
  hand: HandPointer,
  openness: number,
  tilt: number,
): void {
  const size = hand.span;
  const open = clamp(openness, 0, 1.35);
  const curl = 1 - clamp(open, 0, 1);
  const spread = 0.18 + clamp(open, 0, 1) * 0.62;
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);

  const place = (lx: number, ly: number): Landmark => ({
    x: hand.x + lx * c - ly * s,
    y: hand.y + lx * s + ly * c,
  });

  const pts: Landmark[] = new Array(21);
  pts[0] = place(0, size * 0.92);
  pts[1] = place(-size * 0.42, size * 0.28);
  pts[2] = place(-size * (0.62 + spread * 0.15), size * (0.08 + curl * 0.22));
  pts[3] = place(-size * (0.78 + spread * 0.28), size * (-0.08 + curl * 0.42));
  pts[4] = place(-size * (0.72 + spread * 0.55), size * (-0.22 - open * 0.28 + curl * 0.7));

  const fingers = [
    { mcp: 5, baseX: -0.38, tipSpread: -1 },
    { mcp: 9, baseX: -0.08, tipSpread: -0.28 },
    { mcp: 13, baseX: 0.22, tipSpread: 0.42 },
    { mcp: 17, baseX: 0.48, tipSpread: 1 },
  ];

  for (const finger of fingers) {
    const mcpX = finger.baseX * size;
    const mcpY = -size * 0.42;
    pts[finger.mcp] = place(mcpX, mcpY);
    const extend = size * (0.28 + open * 0.92);
    const tipX = mcpX + finger.tipSpread * spread * size * 0.55;
    pts[finger.mcp + 1] = place(mcpX + (tipX - mcpX) * 0.38, mcpY - extend * 0.34 + curl * size * 0.18);
    pts[finger.mcp + 2] = place(mcpX + (tipX - mcpX) * 0.72, mcpY - extend * 0.68 + curl * size * 0.38);
    pts[finger.mcp + 3] = place(tipX, mcpY - extend + curl * size * 0.62);
  }

  hand.landmarks = pts;
  hand.tipX = pts[8].x;
  hand.tipY = pts[8].y;
}
