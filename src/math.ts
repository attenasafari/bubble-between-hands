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

export function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

/** Adaptive low-pass: heavy smoothing at rest, low lag once the signal moves. */
export class OneEuroFilter {
  private x = 0;
  private dx = 0;
  private ready = false;

  private minCutoff: number;
  private beta: number;
  private dCutoff: number;

  constructor(minCutoff = 1.35, beta = 0.014, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  reset(value: number): void {
    this.x = value;
    this.dx = 0;
    this.ready = true;
  }

  get value(): number {
    return this.x;
  }

  get velocity(): number {
    return this.dx;
  }

  filter(value: number, dt: number): number {
    const step = Math.max(dt, 1 / 240);
    if (!this.ready) {
      this.reset(value);
      return value;
    }
    const rawDx = (value - this.x) / step;
    this.dx += this.alpha(this.dCutoff, step) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += this.alpha(cutoff, step) * (value - this.x);
    return this.x;
  }

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * Math.max(0.01, cutoff));
    return 1 / (1 + tau / dt);
  }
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
