import { clamp, dist, expSmooth } from "./math.ts";
import type { ContourPoint, HandPointer, Particle, Settings } from "./types.ts";

export type FilmPhase = "none" | "held" | "float" | "burst";
export type FilmEvent = "spawn" | "pop" | null;

const CONTOUR = 80;

type SoftPoint = {
  x: number;
  y: number;
  vx: number;
  vy: number;
};

export type SoapFilm = {
  slot: number;
  alive: boolean;
  needsClose: boolean;
  merged: boolean;
  points: SoftPoint[];
  contour: ContourPoint[];
  cx: number;
  cy: number;
  vx: number;
  vy: number;
  area: number;
  restArea: number;
  perimeter: number;
  restPerimeter: number;
  openness: number;
  strain: number;
  tension: number;
  stretch: number;
  wobbleEnergy: number;
  rupture: number;
  retract: number;
  age: number;
  fade: number;
};

export class FilmWorld {
  phase: FilmPhase = "none";
  films: SoapFilm[] = [];
  particles: Particle[] = [];
  lastEvent: FilmEvent = null;
  popEnergy = 0;
  stretch = 1;
  tension = 0;
  time = 0;
  x = 0;
  y = 0;
  private needsJoin = false;
  private floatLife = 0;

  reset(): void {
    this.phase = "none";
    this.films = [];
    this.particles = [];
    this.lastEvent = null;
    this.stretch = 1;
    this.tension = 0;
    this.needsJoin = false;
    this.floatLife = 0;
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
    this.updateParticles(dt, height);

    const both = hands[0].present && hands[1].present;
    const film = this.ensureFilm();

    if (film.retract > 0) {
      this.advanceRetract(film, dt);
    } else if (this.phase === "float" && film.alive) {
      this.drift(film, dt, width, height, reducedMotion);
    } else if (both) {
      this.updateHeld(film, hands, settings, dt, width, reducedMotion);
    } else if (film.alive && this.phase === "held") {
      this.phase = "float";
      this.floatLife = 2.4;
    } else if (!both) {
      film.alive = false;
      this.phase = this.particles.length > 0 ? "burst" : "none";
    }

    if (film.retract > 0 || this.particles.length > 0) {
      this.phase = "burst";
      this.stretch = film.alive ? film.stretch : 1;
      this.tension = 0;
      if (film.alive) {
        this.x = film.cx;
        this.y = film.cy;
      }
    } else if (film.alive) {
      this.stretch = film.stretch;
      this.tension = film.tension;
      this.x = film.cx;
      this.y = film.cy;
      if (this.phase !== "float") this.phase = "held";
    } else {
      this.phase = "none";
      this.stretch = 1;
      this.tension = 0;
    }
  }

  private ensureFilm(): SoapFilm {
    if (this.films[0]) return this.films[0];
    const film = createFilm();
    this.films = [film];
    return film;
  }

  private updateHeld(
    film: SoapFilm,
    hands: [HandPointer, HandPointer],
    settings: Settings,
    dt: number,
    width: number,
    reducedMotion: boolean,
  ): void {
    const left = hands[0].x <= hands[1].x ? hands[0] : hands[1];
    const right = hands[0].x <= hands[1].x ? hands[1] : hands[0];
    const gap = dist(left, right);
    const birthGap = Math.max(78, (left.span + right.span) * 0.92);

    if (this.needsJoin && gap < birthGap) this.needsJoin = false;

    if (!film.alive) {
      if (!this.needsJoin && gap < birthGap && gap > 28) {
        this.spawn(film, left, right, gap);
      }
      return;
    }

    const midX = (left.x + right.x) * 0.5;
    const midY = (left.y + right.y) * 0.5;
    const bob = Math.sin(this.time * Math.PI * 2 * 0.28) * (reducedMotion ? 1.5 : 5.5);
    const targetX = midX;
    const targetY = midY + bob - 6;
    const stiffness = reducedMotion ? 28 : 24;
    const damping = reducedMotion ? 9 : 6.4;
    film.vx += (targetX - film.cx) * stiffness * dt;
    film.vy += (targetY - film.cy) * stiffness * dt;
    film.vy -= 10 * dt;
    film.vx *= Math.exp(-dt * damping);
    film.vy *= Math.exp(-dt * damping);
    film.cx += film.vx * dt;
    film.cy += film.vy * dt;

    const targetSize = clamp(gap * 0.58, 22, width * 0.48);
    film.openness = expSmooth(film.openness, targetSize, dt, 0.26);
    this.rebuildContour(film, left, right, settings, dt, reducedMotion);
    this.measure(film, left, right, width, settings, dt);

    const edge = Math.min(left.x, right.x, width - left.x, width - right.x);
    const edgeLimit = width * 0.07;
    const sepLimit = width * clamp(0.8 + (settings.popStretch - 1.55) * 0.06, 0.85, 0.9);
    if (film.age > 0.35 && (edge < edgeLimit || gap > sepLimit)) {
      this.pop(film, 0.55 + film.tension * 0.4, false);
    }
  }

  private spawn(film: SoapFilm, left: HandPointer, right: HandPointer, gap: number): void {
    film.alive = true;
    film.age = 0;
    film.fade = 1;
    film.retract = 0;
    film.cx = (left.x + right.x) * 0.5;
    film.cy = (left.y + right.y) * 0.5;
    film.vx = 0;
    film.vy = 0;
    film.openness = Math.max(20, gap * 0.52);
    film.tension = 0;
    film.stretch = 1;
    film.points = [];
    for (let i = 0; i < CONTOUR; i += 1) {
      const theta = (i / CONTOUR) * Math.PI * 2;
      film.points.push({
        x: film.cx + Math.cos(theta) * film.openness,
        y: film.cy + Math.sin(theta) * film.openness * 0.92,
        vx: 0,
        vy: 0,
      });
    }
    film.contour = film.points.map((point) => ({ x: point.x, y: point.y }));
    this.floatLife = 0;
    this.lastEvent = "spawn";
  }

  private rebuildContour(
    film: SoapFilm,
    left: HandPointer,
    right: HandPointer,
    settings: Settings,
    dt: number,
    reducedMotion: boolean,
  ): void {
    const wobble = settings.wobble * (reducedMotion ? 0.25 : 1);
    const gap = dist(left, right);
    const angle = Math.atan2(right.y - left.y, right.x - left.x);
    const rx = film.openness * 1.08;
    const ry = film.openness * (0.9 + Math.sin(this.time * 1.3) * 0.025 * wobble);
    const count = film.points.length;

    for (let i = 0; i < count; i += 1) {
      const point = film.points[i];
      const theta = (i / count) * Math.PI * 2;
      const world = theta + angle;
      const dirX = Math.cos(world);
      const dirY = Math.sin(world);
      const towardLeft = Math.max(0, -(dirX * Math.cos(angle) + dirY * Math.sin(angle)));
      const towardRight = Math.max(0, dirX * Math.cos(angle) + dirY * Math.sin(angle));
      const bulge = 1 + towardLeft * 0.08 + towardRight * 0.08;
      const sag = Math.max(0, dirY) * film.openness * 0.06;
      const silky =
        Math.sin(theta * 2 + this.time * 0.7) * 0.045 +
        Math.sin(theta * 3 - this.time * 0.45) * 0.03 +
        Math.sin(theta * 5 + this.time * 0.32) * 0.016;
      const breath = 1 + Math.sin(this.time * 1.15) * 0.018;
      let tx = film.cx + dirX * rx * bulge * breath * (1 + silky * wobble);
      let ty = film.cy + dirY * ry * breath * (1 + silky * wobble) + sag;

      const push = (hand: HandPointer): void => {
        const speed = Math.hypot(hand.vx, hand.vy);
        if (speed < 220) return;
        const hx = point.x - hand.x;
        const hy = point.y - hand.y;
        const d = Math.hypot(hx, hy) || 1;
        if (d < film.openness * 1.15) {
          const indent = Math.min(18, (speed - 220) * 0.02) * (1 - d / (film.openness * 1.15));
          tx -= (hx / d) * indent;
          ty -= (hy / d) * indent;
        }
      };
      push(left);
      push(right);

      if (film.tension > 0.45) {
        const tremor = (film.tension - 0.45) * 7;
        tx += Math.sin(this.time * 26 + i) * tremor;
        ty += Math.cos(this.time * 22 + i * 1.2) * tremor;
      }

      point.vx += (tx - point.x) * 14 * dt;
      point.vy += (ty - point.y) * 14 * dt;
      const prev = film.points[(i - 1 + count) % count];
      const next = film.points[(i + 1) % count];
      point.vx += ((prev.x + next.x) * 0.5 - point.x) * 10 * dt;
      point.vy += ((prev.y + next.y) * 0.5 - point.y) * 10 * dt;
      point.vx *= Math.exp(-dt * 6.5);
      point.vy *= Math.exp(-dt * 6.5);
      point.x += point.vx * dt;
      point.y += point.vy * dt;
    }

    film.contour = film.points.map((point) => ({ x: point.x, y: point.y }));
    film.wobbleEnergy = 0.25 + Math.min(1, gap / 400) * 0.2;
  }

  private measure(
    film: SoapFilm,
    left: HandPointer,
    right: HandPointer,
    width: number,
    settings: Settings,
    dt: number,
  ): void {
    film.age += dt;
    film.area = polygonArea(film.points);
    film.perimeter = polygonPerimeter(film.points);
    const gap = dist(left, right);
    film.stretch = gap / Math.max(40, (left.span + right.span) * 0.7);
    const edge = Math.min(left.x, right.x, width - left.x, width - right.x);
    const edgeBand = width * 0.3;
    const edgeTension = clamp(1 - edge / edgeBand, 0, 1);
    const sepLimit = width * clamp(0.8 + (settings.popStretch - 1.55) * 0.06, 0.85, 0.9);
    const sepTension = clamp((gap / sepLimit - 0.62) / 0.38, 0, 1);
    film.tension = Math.max(edgeTension, sepTension);
    film.strain = film.tension;
  }

  private drift(film: SoapFilm, dt: number, width: number, height: number, reducedMotion: boolean): void {
    this.floatLife -= dt;
    film.vy -= (reducedMotion ? 8 : 16) * dt;
    film.vx += Math.sin(this.time * 1.1) * 8 * dt;
    film.vx *= Math.exp(-dt * 0.4);
    film.cx += film.vx * dt;
    film.cy += film.vy * dt;
    film.cx = clamp(film.cx, 30, width - 30);
    film.fade = clamp(this.floatLife / 2.4, 0, 1);
    film.openness = expSmooth(film.openness, film.openness * 0.98, dt, 0.4);
    for (const point of film.points) {
      point.x += film.vx * dt;
      point.y += film.vy * dt;
    }
    film.contour = film.points.map((point) => ({ x: point.x, y: point.y }));
    if (this.floatLife <= 0 || film.cy < -40 || film.cy > height + 40) {
      this.pop(film, 0.28, true);
    }
  }

  private pop(film: SoapFilm, energy: number, soft: boolean): void {
    film.retract = 0.001;
    film.rupture = Math.floor(Math.random() * Math.max(1, film.points.length));
    this.needsJoin = true;
    this.popEnergy = energy;
    this.lastEvent = "pop";
    this.phase = "burst";
    const count = Math.round((soft ? 12 : 24) + energy * 16);
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.35;
      const speed = (soft ? 40 : 80) + Math.random() * (soft ? 80 : 180 + energy * 160);
      const kind = i % 5 === 0 ? "spark" : i % 3 === 0 ? "mist" : "droplet";
      this.particles.push({
        x: film.cx,
        y: film.cy,
        vx: Math.cos(angle) * speed + film.vx * 0.12,
        vy: Math.sin(angle) * speed + film.vy * 0.12 - 12,
        life: 1,
        maxLife: kind === "mist" ? 1.15 : 0.95,
        size: kind === "mist" ? 6 + Math.random() * 7 : kind === "spark" ? 1.8 : 2.8 + Math.random() * 4.2,
        hue: 168 + Math.random() * 150,
        kind,
      });
    }
  }

  private advanceRetract(film: SoapFilm, dt: number): void {
    film.retract += dt * 3.6;
    for (const point of film.points) {
      point.x += (film.cx - point.x) * Math.min(1, film.retract);
      point.y += (film.cy - point.y) * Math.min(1, film.retract);
    }
    film.contour = film.points.map((point) => ({ x: point.x, y: point.y }));
    if (film.retract >= 1) {
      film.alive = false;
      film.retract = 0;
      film.contour = [];
    }
  }

  private updateParticles(dt: number, height: number): void {
    for (const p of this.particles) {
      p.life -= dt / p.maxLife;
      p.vy += (p.kind === "mist" ? 14 : 140) * dt;
      p.vx *= Math.exp(-dt * 0.8);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y > height + 40) p.life = 0;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }
}

function createFilm(): SoapFilm {
  return {
    slot: 0,
    alive: false,
    needsClose: false,
    merged: true,
    points: [],
    contour: [],
    cx: 0,
    cy: 0,
    vx: 0,
    vy: 0,
    area: 0,
    restArea: 1,
    perimeter: 0,
    restPerimeter: 1,
    openness: 24,
    strain: 0,
    tension: 0,
    stretch: 1,
    wobbleEnergy: 0.2,
    rupture: 0,
    retract: 0,
    age: 0,
    fade: 1,
  };
}

function polygonArea(points: { x: number; y: number }[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) * 0.5;
}

function polygonPerimeter(points: { x: number; y: number }[]): number {
  let peri = 0;
  for (let i = 0; i < points.length; i += 1) {
    peri += dist(points[i], points[(i + 1) % points.length]);
  }
  return peri;
}

export function hintFor(
  mode: "webcam" | "demo",
  hands: [HandPointer, HandPointer],
  world: FilmWorld,
): string {
  if (world.phase === "burst") return "The bubble popped. Bring both palms together to make another.";
  if (world.phase === "float") return "The bubble slipped free and is drifting up.";
  const film = world.films[0];
  if (film?.alive && film.tension > 0.42) return "The film is thinning near its limit. Ease back, or pull to the edge to pop.";
  if (film?.alive) return "Slowly pull your hands apart. Bring them together to shrink the bubble.";
  const count = Number(hands[0].present) + Number(hands[1].present);
  if (mode === "demo") return "Drag sideways to pull the palms apart. Move toward the edges to pop.";
  if (count < 2) return "Hold both hands up in front of the camera.";
  return "Bring both palms close together until a small bubble forms.";
}
