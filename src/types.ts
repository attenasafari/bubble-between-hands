import type { Vec } from "./math.ts";

export type PlayMode = "idle" | "webcam" | "demo";

export type HandPointer = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  present: boolean;
  tipX: number;
  tipY: number;
  span: number;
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

export type Shockwave = {
  x: number;
  y: number;
  radius: number;
  life: number;
};

export type ContourPoint = Vec;
