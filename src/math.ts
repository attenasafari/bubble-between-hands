export type Vec = { x: number; y: number };

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function dist(a: Vec, b: Vec): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function expSmooth(current: number, target: number, dt: number, tau: number): number {
  const alpha = 1 - Math.exp(-dt / Math.max(0.0001, tau));
  return current + (target - current) * alpha;
}

export function coverMap(
  nx: number,
  ny: number,
  videoW: number,
  videoH: number,
  canvasW: number,
  canvasH: number,
): Vec {
  const videoAspect = videoW / Math.max(1, videoH);
  const canvasAspect = canvasW / Math.max(1, canvasH);
  let drawW = canvasW;
  let drawH = canvasH;
  let offsetX = 0;
  let offsetY = 0;
  if (canvasAspect > videoAspect) {
    drawW = canvasW;
    drawH = canvasW / videoAspect;
    offsetY = (canvasH - drawH) / 2;
  } else {
    drawH = canvasH;
    drawW = canvasH * videoAspect;
    offsetX = (canvasW - drawW) / 2;
  }
  return {
    x: offsetX + nx * drawW,
    y: offsetY + ny * drawH,
  };
}
