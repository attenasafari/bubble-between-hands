import { clamp, dist, expSmooth } from "./math.ts";
import { BASE_IDS, TIP_IDS, palmCenter } from "./handShape.ts";
import type { ContourPoint, HandPointer, Particle, Settings } from "./types.ts";

export type FilmPhase = "none" | "held" | "burst";
export type FilmEvent = "spawn" | "pop" | null;

const CONTOUR = 84;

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

  reset(): void {
    this.phase = "none";
    this.films = [];
    this.particles = [];
    this.lastEvent = null;
    this.stretch = 1;
    this.tension = 0;
  }

  update(
    hands: [HandPointer, HandPointer],
    settings: Settings,
    dt: number,
    _width: number,
    height: number,
    reducedMotion: boolean,
  ): void {
    this.time += dt;
    this.lastEvent = null;
    this.updateParticles(dt, height);

    const present = hands.filter((hand) => hand.present);
    const canMerge =
      hands[0].present &&
      hands[1].present &&
      dist(hands[0], hands[1]) < (hands[0].span + hands[1].span) * 1.15;

    if (canMerge) {
      this.updateMerged(hands, settings, dt, reducedMotion);
    } else {
      this.dropMerged();
      for (let slot = 0; slot < 2; slot += 1) {
        this.updateSlot(slot, hands[slot], settings, dt, reducedMotion);
      }
    }

    const live = this.films.filter((film) => film.alive);
    if (live.length > 0) {
      this.phase = "held";
      this.stretch = Math.max(...live.map((film) => film.stretch));
      this.tension = Math.max(...live.map((film) => film.tension));
      this.x = live[0].cx;
      this.y = live[0].cy;
    } else if (this.particles.length > 0) {
      this.phase = "burst";
      this.stretch = 1;
      this.tension = 0;
    } else {
      this.phase = "none";
      this.stretch = 1;
      this.tension = 0;
    }

    if (present.length === 0 && live.length === 0 && this.particles.length === 0) {
      this.phase = "none";
    }
  }

  private updateSlot(
    slot: number,
    hand: HandPointer,
    settings: Settings,
    dt: number,
    reducedMotion: boolean,
  ): void {
    let film = this.films.find((item) => item.slot === slot && !item.merged);
    if (!hand.present) {
      if (film) film.alive = false;
      return;
    }

    if (!film) {
      film = createFilm(slot, hand);
      this.films.push(film);
    }

    if (film.needsClose && hand.openness < 0.34) {
      film.needsClose = false;
    }

    if (!film.alive) {
      if (!film.needsClose && hand.openness > 0.06) {
        respawnFilm(film, hand);
        this.lastEvent = "spawn";
      }
      return;
    }

    if (film.retract > 0) {
      this.advanceRetract(film, dt);
      return;
    }

    this.simulate(film, [hand], settings, dt, reducedMotion);
    this.measure(film, settings);
    const jerk = Math.hypot(hand.vx, hand.vy);
    const stretchedFar = film.openness > 1.22 || film.tension >= 1;
    if (film.age > 0.45 && (stretchedFar || (jerk > 1200 && film.openness > 0.85))) {
      this.pop(film, jerk > 1200 ? 0.9 : 0.5 + film.tension * 0.45);
    }
  }

  private updateMerged(
    hands: [HandPointer, HandPointer],
    settings: Settings,
    dt: number,
    reducedMotion: boolean,
  ): void {
    for (const film of this.films) {
      if (!film.merged) film.alive = false;
    }
    let film = this.films.find((item) => item.merged);
    const open = (hands[0].openness + hands[1].openness) * 0.5;
    if (!film) {
      film = createFilm(2, hands[0]);
      film.merged = true;
      this.films.push(film);
    }
    if (film.needsClose && open < 0.34) film.needsClose = false;
    if (!film.alive) {
      if (!film.needsClose && open > 0.08) {
        respawnFilm(film, hands[0]);
        this.lastEvent = "spawn";
      }
      return;
    }
    if (film.retract > 0) {
      this.advanceRetract(film, dt);
      return;
    }
    this.simulate(film, hands, settings, dt, reducedMotion);
    this.measure(film, settings);
    const span = dist(hands[0], hands[1]);
    film.stretch = Math.max(film.stretch, span / Math.max(40, (hands[0].span + hands[1].span) * 0.85));
    film.tension = clamp((film.stretch - 1) / Math.max(0.25, settings.popStretch - 1), 0, 1.3);
    if (film.tension >= 1) this.pop(film, 0.7);
  }

  private dropMerged(): void {
    const merged = this.films.find((item) => item.merged);
    if (merged) merged.alive = false;
  }

  private simulate(
    film: SoapFilm,
    hands: HandPointer[],
    settings: Settings,
    dt: number,
    reducedMotion: boolean,
  ): void {
    const wobble = settings.wobble * (reducedMotion ? 0.28 : 1);
    const attractors = collectAttractors(hands);
    const palm = averagePalm(hands);
    const openness = hands.reduce((sum, hand) => sum + hand.openness, 0) / hands.length;
    film.openness = expSmooth(film.openness, openness, dt, openness > film.openness ? 0.2 : 0.12);
    film.vx = expSmooth(film.vx, hands[0].vx, dt, 0.08);
    film.vy = expSmooth(film.vy, hands[0].vy, dt, 0.08);

    const palmSpan = hands.reduce((sum, hand) => sum + hand.span, 0) / hands.length;
    const restRadius = palmSpan * (0.2 + Math.pow(clamp(film.openness, 0, 1), 1.08) * 0.92);
    const targets = buildTargets(hands, palm, restRadius, film.openness, this.time, wobble, film.tension);

    const count = film.points.length;
    for (let i = 0; i < count; i += 1) {
      const point = film.points[i];
      const prev = film.points[(i - 1 + count) % count];
      const next = film.points[(i + 1) % count];
      const target = targets[i];

      const spring = 18 + film.openness * 10;
      point.vx += (target.x - point.x) * spring * dt;
      point.vy += (target.y - point.y) * spring * dt;

      const neighborX = (prev.x + next.x) * 0.5;
      const neighborY = (prev.y + next.y) * 0.5;
      point.vx += (neighborX - point.x) * 26 * dt;
      point.vy += (neighborY - point.y) * 26 * dt;

      let nearest = attractors[0];
      let nearestD = dist(point, nearest);
      for (const attractor of attractors) {
        const d = dist(point, attractor);
        if (d < nearestD) {
          nearest = attractor;
          nearestD = d;
        }
      }
        const pull = 0.04 + film.openness * 0.08;
      point.vx += (nearest.x - point.x) * pull * dt * 3;
      point.vy += (nearest.y - point.y) * pull * dt * 3;

      const dx = point.x - palm.x;
      const dy = point.y - palm.y;
      const radius = Math.hypot(dx, dy) || 1;
      const pressure = (restRadius * 0.72 - radius) * 2.2;
      point.vx += (dx / radius) * pressure * dt;
      point.vy += (dy / radius) * pressure * dt;

      const mode =
        Math.sin(i * 0.41 + this.time * 1.7) * 18 +
        Math.sin(i * 0.19 - this.time * 1.15) * 11 +
        Math.sin(i * 0.73 + this.time * 2.4) * 6;
      point.vx += (-dy / radius) * mode * wobble * dt;
      point.vy += (dx / radius) * mode * wobble * dt;

      point.vx += film.vx * 0.55 * dt;
      point.vy += film.vy * 0.55 * dt;

      if (film.tension > 0.7) {
        const tremor = (film.tension - 0.7) * 90;
        point.vx += Math.sin(this.time * 38 + i) * tremor * dt;
        point.vy += Math.cos(this.time * 34 + i * 1.3) * tremor * dt;
      }

      const damp = Math.exp(-dt * 7.2);
      point.vx *= damp;
      point.vy *= damp;
      point.x += point.vx * dt;
      point.y += point.vy * dt;
    }

    film.cx = 0;
    film.cy = 0;
    for (const point of film.points) {
      film.cx += point.x;
      film.cy += point.y;
    }
    film.cx /= count;
    film.cy /= count;
    film.contour = film.points.map((point) => ({ x: point.x, y: point.y }));
    film.wobbleEnergy = clamp(film.wobbleEnergy + Math.hypot(film.vx, film.vy) * dt * 0.002, 0.1, 1.8);
    film.wobbleEnergy *= Math.exp(-dt * 1.2);
    film.restArea = Math.max(1, polygonArea(targets));
    film.restPerimeter = Math.max(1, polygonPerimeter(targets));
    film.age += dt;
  }

  private measure(film: SoapFilm, settings: Settings): void {
    film.area = polygonArea(film.points);
    film.perimeter = polygonPerimeter(film.points);
    const areaStrain = film.area / Math.max(1, film.restArea);
    const periStrain = film.perimeter / Math.max(1, film.restPerimeter);
    const overOpen = Math.max(0, film.openness - 1.02);
    film.stretch = Math.max(1, areaStrain * 0.35 + periStrain * 0.25, 1 + overOpen * 3.2);
    const limit = settings.popStretch;
    film.strain = film.stretch;
    film.tension = clamp(overOpen / Math.max(0.12, (limit - 1) * 0.22) + Math.max(0, film.stretch - 1.35) * 0.4, 0, 1.35);
  }

  private pop(film: SoapFilm, energy: number): void {
    film.retract = 0.001;
    film.rupture = Math.floor(Math.random() * film.points.length);
    film.needsClose = true;
    this.popEnergy = energy;
    this.lastEvent = "pop";
    const count = Math.round(22 + energy * 20);
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const speed = 70 + Math.random() * (150 + energy * 210);
      const kind = i % 5 === 0 ? "spark" : i % 3 === 0 ? "mist" : "droplet";
      this.particles.push({
        x: film.cx,
        y: film.cy,
        vx: Math.cos(angle) * speed + film.vx * 0.15,
        vy: Math.sin(angle) * speed + film.vy * 0.15 - 16,
        life: 1,
        maxLife: kind === "mist" ? 1.2 : 0.95,
        size: kind === "mist" ? 6 + Math.random() * 8 : kind === "spark" ? 1.8 : 2.8 + Math.random() * 4.4,
        hue: 168 + Math.random() * 150,
        kind,
      });
    }
  }

  private advanceRetract(film: SoapFilm, dt: number): void {
    film.retract += dt * 3.4;
    const count = film.points.length;
    const origin = film.points[film.rupture];
    for (let i = 0; i < count; i += 1) {
      const point = film.points[i];
      const away = ((i - film.rupture + count) % count) / count;
      const pull = film.retract * (0.35 + away);
      point.x += (film.cx - point.x) * Math.min(1, pull);
      point.y += (film.cy - point.y) * Math.min(1, pull);
      point.x += (origin.x - point.x) * 0.04;
      point.y += (origin.y - point.y) * 0.04;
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
      p.vy += (p.kind === "mist" ? 16 : 150) * dt;
      p.vx *= Math.exp(-dt * 0.85);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y > height + 40) p.life = 0;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }
}

function createFilm(slot: number, hand: HandPointer): SoapFilm {
  const film: SoapFilm = {
    slot,
    alive: false,
    needsClose: false,
    merged: false,
    points: [],
    contour: [],
    cx: hand.x,
    cy: hand.y,
    vx: 0,
    vy: 0,
    area: 0,
    restArea: 1,
    perimeter: 0,
    restPerimeter: 1,
    openness: hand.openness,
    strain: 1,
    tension: 0,
    stretch: 1,
    wobbleEnergy: 0.2,
    rupture: 0,
    retract: 0,
    age: 0,
  };
  return film;
}

function respawnFilm(film: SoapFilm, hand: HandPointer): void {
  film.alive = true;
  film.retract = 0;
  film.age = 0;
  film.openness = Math.min(hand.openness, 0.2);
  film.points = [];
  const radius = hand.span * 0.22;
  for (let i = 0; i < CONTOUR; i += 1) {
    const theta = (i / CONTOUR) * Math.PI * 2;
    film.points.push({
      x: hand.x + Math.cos(theta) * radius,
      y: hand.y + Math.sin(theta) * radius * 0.86,
      vx: 0,
      vy: 0,
    });
  }
  film.contour = film.points.map((point) => ({ x: point.x, y: point.y }));
  film.cx = hand.x;
  film.cy = hand.y;
}

function collectAttractors(hands: HandPointer[]): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  for (const hand of hands) {
    for (const id of [...BASE_IDS, ...TIP_IDS, 0]) {
      points.push(hand.landmarks[id]);
    }
  }
  return points;
}

function averagePalm(hands: HandPointer[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const hand of hands) {
    const palm = palmCenter(hand.landmarks);
    x += palm.x;
    y += palm.y;
  }
  return { x: x / hands.length, y: y / hands.length };
}

function buildTargets(
  hands: HandPointer[],
  palm: { x: number; y: number },
  restRadius: number,
  openness: number,
  time: number,
  wobble: number,
  tension: number,
): ContourPoint[] {
  const targets: ContourPoint[] = [];
  for (let i = 0; i < CONTOUR; i += 1) {
    const theta = (i / CONTOUR) * Math.PI * 2;
    const dirX = Math.cos(theta);
    const dirY = Math.sin(theta);
    let radius = restRadius;
    for (const hand of hands) {
      for (const id of TIP_IDS) {
        const tip = hand.landmarks[id];
        const tx = tip.x - palm.x;
        const ty = tip.y - palm.y;
        const tipLen = Math.hypot(tx, ty) || 1;
        const align = Math.max(0, (dirX * tx + dirY * ty) / tipLen);
        radius = Math.max(radius, tipLen * Math.pow(align, 1.6) * (0.22 + clamp(openness, 0, 1.25) * 0.78));
      }
    }
    const organic =
      Math.sin(theta * 3 + time * 0.7) * 0.08 +
      Math.sin(theta * 5 - time * 0.45) * 0.05 +
      Math.sin(theta * 2 + time * 1.1) * 0.04;
    radius *= 1 + organic * wobble * (0.7 + tension * 0.5);
    targets.push({
      x: palm.x + dirX * radius,
      y: palm.y + dirY * radius,
    });
  }
  return targets;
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
  if (world.phase === "burst") return "The film popped. Close your palm, then open it again.";
  const live = world.films.find((film) => film.alive);
  if (live && live.needsClose) return "Close your palm, then open it to form a new film.";
    if (live && (live.tension > 0.55 || live.openness > 1.05)) return "The film is thinning. Ease off, or stretch until it pops.";
  if (live && live.openness < 0.28) return "A small film is sitting in the palm. Slowly open your hand.";
  if (live) return "Open and close slowly. The film follows the hand, then pops if stretched too far.";
  if (mode === "demo") return "Move the pointer. Scroll or drag up to open the palm.";
  const count = Number(hands[0].present) + Number(hands[1].present);
  if (count === 0) return "Hold a hand up in front of the camera.";
  return "Coat the palm, then slowly open your hand.";
}
