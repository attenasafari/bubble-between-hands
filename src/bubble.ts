import { clamp, dist, expSmooth } from "./math.ts";
import type { ContourPoint, HandPointer, Particle, Settings, Shockwave } from "./types.ts";

export type BubblePhase = "none" | "held" | "float" | "burst";

export type BubbleEvent = "spawn" | "pop" | null;

const CONTOUR = 72;

export class BubbleWorld {
  phase: BubblePhase = "none";
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  angle = 0;
  halfLen = 46;
  halfThick = 46;
  stretch = 1;
  tension = 0;
  wobbleEnergy = 0.2;
  time = 0;
  cooldown = 0;
  formHold = 0;
  lostHold = 0;
  restDist = 90;
  particles: Particle[] = [];
  shockwaves: Shockwave[] = [];
  contour: ContourPoint[] = [];
  lastEvent: BubbleEvent = null;
  popEnergy = 0;

  reset(): void {
    this.phase = "none";
    this.particles = [];
    this.shockwaves = [];
    this.cooldown = 0;
    this.formHold = 0;
    this.lostHold = 0;
    this.lastEvent = null;
  }

  update(
    hands: [HandPointer, HandPointer],
    settings: Settings,
    dt: number,
    width: number,
    height: number,
    reducedMotion: boolean,
  ): void {
    this.time += dt;
    this.lastEvent = null;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.updateParticles(dt, height);
    this.updateShockwaves(dt);

    const present = hands.filter((hand) => hand.present);
    const both = hands[0].present && hands[1].present;
    const span = both ? dist(hands[0], hands[1]) : 0;
    const closing = both ? closingSpeed(hands[0], hands[1]) : 0;
    const separating = both ? -closing : 0;

    if (this.phase === "none") {
      if (both && this.cooldown <= 0) {
        const formDist = formThreshold(hands, width, height);
        if (span < formDist && span > 36) {
          this.formHold += dt;
          if (this.formHold > 0.12) this.spawn(hands, span);
        } else {
          this.formHold = 0;
        }
      } else {
        this.formHold = 0;
      }
    } else if (this.phase === "held") {
      if (both) {
        this.lostHold = 0;
        this.holdBetween(hands, span, separating, settings, dt, reducedMotion);
        const clap = span < this.restDist * 0.7 && closing > 520;
        if (this.tension >= 1 || clap) {
          this.pop(clap ? 0.85 : 0.45 + this.tension * 0.55);
        }
      } else if (present.length === 1) {
        this.lostHold += dt;
        if (this.lostHold > 0.18) this.phase = "float";
      } else {
        this.lostHold += dt;
        if (this.lostHold > 0.22) this.phase = "float";
      }
    } else if (this.phase === "float") {
      this.float(dt, width, reducedMotion);
      if (both && span < formThreshold(hands, width, height) * 1.15) {
        this.phase = "held";
        this.lostHold = 0;
      } else {
        for (const hand of present) {
          this.nudge(hand, dt);
          if (this.hitBy(hand) && Math.hypot(hand.vx, hand.vy) > 380) {
            this.pop(0.7);
            break;
          }
          if (this.hitByTip(hand) && Math.hypot(hand.vx, hand.vy) > 260) {
            this.pop(0.62);
            break;
          }
        }
      }
    } else if (this.phase === "burst") {
      if (this.particles.length === 0 && this.shockwaves.length === 0) {
        this.phase = "none";
        this.cooldown = 0.45;
      }
    }

    if (this.phase === "held" || this.phase === "float") {
      this.rebuildContour(settings, reducedMotion);
    }
  }

  pokeAt(x: number, y: number): boolean {
    if (this.phase !== "float" && this.phase !== "held") return false;
    const dx = x - this.x;
    const dy = y - this.y;
    const c = Math.cos(-this.angle);
    const s = Math.sin(-this.angle);
    const lx = dx * c - dy * s;
    const ly = dx * s + dy * c;
    const inside = (lx * lx) / (this.halfLen * this.halfLen) + (ly * ly) / (this.halfThick * this.halfThick) <= 1.15;
    if (inside) {
      this.pop(0.66);
      return true;
    }
    return false;
  }

  private spawn(hands: [HandPointer, HandPointer], span: number): void {
    this.phase = "held";
    this.x = (hands[0].x + hands[1].x) / 2;
    this.y = (hands[0].y + hands[1].y) / 2;
    this.vx = 0;
    this.vy = 0;
    this.restDist = clamp(span, 80, 190);
    this.halfLen = this.restDist * 0.48;
    this.halfThick = this.halfLen * 0.96;
    this.stretch = 1;
    this.tension = 0;
    this.wobbleEnergy = 0.35;
    this.angle = Math.atan2(hands[1].y - hands[0].y, hands[1].x - hands[0].x);
    this.formHold = 0;
    this.lastEvent = "spawn";
  }

  private holdBetween(
    hands: [HandPointer, HandPointer],
    span: number,
    separating: number,
    settings: Settings,
    dt: number,
    reducedMotion: boolean,
  ): void {
    const midX = (hands[0].x + hands[1].x) / 2;
    const midY = (hands[0].y + hands[1].y) / 2;
    const targetAngle = Math.atan2(hands[1].y - hands[0].y, hands[1].x - hands[0].x);
    this.angle = lerpAngle(this.angle, targetAngle, 1 - Math.exp(-dt / 0.05));
    this.x = expSmooth(this.x, midX, dt, 0.045);
    this.y = expSmooth(this.y, midY, dt, 0.045);

    this.stretch = span / Math.max(1, this.restDist);
    const slowBonus = separating < 180 ? 0.28 : 0;
    const yank = Math.max(0, separating - 260) / 900;
    const limit = settings.popStretch + slowBonus;
    this.tension = clamp((this.stretch - 1) / Math.max(0.2, limit - 1) + yank, 0, 1.25);

    const restR = this.restDist * 0.48;
    const targetLen = restR * Math.min(1.38, 0.94 + this.stretch * 0.18);
    const targetThick = restR * Math.max(0.86, 1.06 / Math.sqrt(Math.max(1, this.stretch)));
    const stiffness = reducedMotion ? 0.04 : 0.07;
    this.halfLen = expSmooth(this.halfLen, targetLen, dt, stiffness);
    this.halfThick = expSmooth(this.halfThick, targetThick, dt, stiffness);
    this.wobbleEnergy = clamp(this.wobbleEnergy + Math.abs(separating) * dt * 0.0018, 0.12, 1.6);
    this.wobbleEnergy *= Math.exp(-dt * 1.4);
  }

  private float(dt: number, width: number, reducedMotion: boolean): void {
    this.vy -= (reducedMotion ? 18 : 36) * dt;
    this.vx += Math.sin(this.time * 1.3) * 10 * dt;
    this.vx *= Math.exp(-dt * 0.6);
    this.vy *= Math.exp(-dt * 0.25);
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.x = clamp(this.x, 40, width - 40);
    this.halfLen = expSmooth(this.halfLen, this.restDist * 0.48, dt, 0.16);
    this.halfThick = expSmooth(this.halfThick, this.restDist * 0.48, dt, 0.16);
    this.stretch = expSmooth(this.stretch, 1, dt, 0.2);
    this.tension = expSmooth(this.tension, 0.08, dt, 0.2);
    this.wobbleEnergy = 0.28 + Math.sin(this.time * 2.1) * 0.08;
    this.angle = lerpAngle(this.angle, -Math.PI / 2, 1 - Math.exp(-dt / 0.4));
  }

  private nudge(hand: HandPointer, dt: number): void {
    const d = dist(hand, this);
    const reach = Math.max(this.halfLen, this.halfThick) + 36;
    if (d < reach && d > 1) {
      const push = (1 - d / reach) * 220 * dt;
      this.vx += ((this.x - hand.x) / d) * push * 8;
      this.vy += ((this.y - hand.y) / d) * push * 8;
    }
  }

  private hitBy(hand: HandPointer): boolean {
    return dist(hand, this) < Math.max(this.halfLen, this.halfThick) * 0.92;
  }

  private hitByTip(hand: HandPointer): boolean {
    return Math.hypot(hand.tipX - this.x, hand.tipY - this.y) < Math.max(this.halfLen, this.halfThick) * 0.95;
  }

  private pop(energy: number): void {
    this.phase = "burst";
    this.popEnergy = energy;
    this.lastEvent = "pop";
    this.shockwaves.push({ x: this.x, y: this.y, radius: 12, life: 1 });
    const count = Math.round(26 + energy * 22);
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.3;
      const speed = 80 + Math.random() * (180 + energy * 220);
      const kind = i % 5 === 0 ? "spark" : i % 3 === 0 ? "mist" : "droplet";
      this.particles.push({
        x: this.x,
        y: this.y,
        vx: Math.cos(angle) * speed + this.vx * 0.2,
        vy: Math.sin(angle) * speed + this.vy * 0.2 - 20,
        life: 1,
        maxLife: kind === "mist" ? 1.45 : 1.15,
        size: kind === "mist" ? 7 + Math.random() * 9 : kind === "spark" ? 2.2 : 3.6 + Math.random() * 5.2,
        hue: 170 + Math.random() * 160,
        kind,
      });
    }
  }

  private updateParticles(dt: number, height: number): void {
    for (const p of this.particles) {
      p.life -= dt / p.maxLife;
      p.vy += (p.kind === "mist" ? 18 : 140) * dt;
      p.vx *= Math.exp(-dt * 0.8);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y > height + 40) p.life = 0;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  private updateShockwaves(dt: number): void {
    for (const wave of this.shockwaves) {
      wave.life -= dt * 1.6;
      wave.radius += 280 * dt;
    }
    this.shockwaves = this.shockwaves.filter((wave) => wave.life > 0);
  }

  private rebuildContour(settings: Settings, reducedMotion: boolean): void {
    const wobble = settings.wobble * (reducedMotion ? 0.35 : 1);
    const tremor = this.tension > 0.72 ? (this.tension - 0.72) * 7 : 0;
    this.contour = [];
    for (let i = 0; i < CONTOUR; i += 1) {
      const theta = (i / CONTOUR) * Math.PI * 2;
      const wave =
        Math.sin(theta * 3 + this.time * 2.2) * 0.55 +
        Math.sin(theta * 5 - this.time * 1.5) * 0.28 +
        Math.sin(theta * 2 + this.time * 3.1) * 0.17 +
        Math.sin(theta * 11 + this.time * 16) * tremor * 0.08;
      const radial = 1 + wave * 0.028 * wobble * (0.55 + this.wobbleEnergy);
      const lx = Math.cos(theta) * this.halfLen * radial;
      const ly = Math.sin(theta) * this.halfThick * radial;
      const c = Math.cos(this.angle);
      const s = Math.sin(this.angle);
      this.contour.push({
        x: this.x + lx * c - ly * s,
        y: this.y + lx * s + ly * c,
      });
    }
  }
}

function formThreshold(hands: [HandPointer, HandPointer], width: number, height: number): number {
  const span = (hands[0].span + hands[1].span) * 0.5;
  return clamp(Math.max(span * 2.6, Math.min(width, height) * 0.24), 130, 280);
}

function closingSpeed(a: HandPointer, b: HandPointer): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy) || 1;
  return ((a.vx - b.vx) * dx + (a.vy - b.vy) * dy) / d;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export function hintFor(
  mode: "webcam" | "demo",
  hands: [HandPointer, HandPointer],
  world: BubbleWorld,
): string {
  if (world.phase === "burst") return "Pop!";
  if (mode === "demo") {
    if (world.phase === "float") return "The bubble is free. Tap it, or pop it.";
    if (world.phase === "held" && world.tension > 0.72) return "Pull until it pops!";
    if (world.phase === "held") return "Slowly pull to stretch the bubble";
    return "Drag, or use two fingers, to stretch the bubble";
  }
  if (world.phase === "float") return "The bubble is free. Touch it gently, or pop it.";
  if (world.phase === "held" && world.tension > 0.72) return "Pull until it pops!";
  if (world.phase === "held") return "Slowly move your hands apart";
  const count = Number(hands[0].present) + Number(hands[1].present);
  if (count < 2) return "Bring both hands close in front of the camera";
  return "Hold both hands close until the bubble forms";
}
