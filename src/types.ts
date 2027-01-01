import type { Vec } from "./math.ts";

export type PlayMode = "idle" | "webcam" | "demo";

export type Landmark = Vec;

export type HandPointer = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  present: boolean;
  tipX: number;
  tipY: number;
  span: number;
  openness: number;
  landmarks: Landmark[];
  rawX: number;
  rawY: number;
  confidence: number;
};

export type Settings = {
  popStretch: number;
  iridescence: number;
  wobble: number;
  dim: number;
};

export type ParticleKind = "droplet" | "mist" | "spark";

export type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  hue: number;
  kind: ParticleKind;
};

export type ContourPoint = Vec;

export function emptyLandmarks(): Landmark[] {
  return Array.from({ length: 21 }, () => ({ x: 0, y: 0 }));
}

export function emptyHand(): HandPointer {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    present: false,
    tipX: 0,
    tipY: 0,
    span: 48,
    openness: 0,
    landmarks: emptyLandmarks(),
    rawX: 0,
    rawY: 0,
    confidence: 0,
  };
}
