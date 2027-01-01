import { contactCentroid, facingContacts, handInsideFrame } from "./handShape.ts";
import { clamp, dist, easeOutCubic } from "./math.ts";
import type { ContourPoint, HandPointer, Landmark, Particle, Settings } from "./types.ts";

export type FilmPhase = "none" | "held" | "burst";
export type FilmEvent = "spawn" | "pop" | null;

const CONTOUR = 112;

type SoftPoint = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  wave: number;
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
  ruptureAngle: number;
  hole: number;
  retract: number;
  age: number;
  fade: number;
  radius: number;
  radiusVel: number;
  birth: number;
  shrink: number;
  swirl: number;
  leftAnchorX: number;
  leftAnchorY: number;
  rightAnchorX: number;
  rightAnchorY: number;
  leftContacts: Landmark[];
  rightContacts: Landmark[];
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
  private lostHold = 0;
  private respawnWait = 0;

  reset(): void {
    this.phase = "none";
    this.films = [];
    this.particles = [];
    this.lastEvent = null;
    this.stretch = 1;
    this.tension = 0;
    this.needsJoin = false;
    this.lostHold = 0;
    this.respawnWait = 0;
  }

  update(
    hands: [HandPointer, HandPointer],
    settings: Settings,
    dt: number,
    width: number,
    height: number,
    reducedMotion: boolean,
  ): void {
    const step = Math.min(0.1, Math.max(0.001, dt));
    this.time += step;
    this.respawnWait = Math.max(0, this.respawnWait - step);
    this.lastEvent = null;
    this.updateParticles(step, height);

    const both =
      hands[0].present &&
      hands[1].present &&
      handInsideFrame(hands[0], width, height) &&
      handInsideFrame(hands[1], width, height) &&
      !handsShareSkin(hands[0], hands[1]);
    const film = this.ensureFilm();

    if (film.retract > 0) {
      this.advanceRupture(film, step, width, height);
    } else if (both) {
      this.lostHold = 0;
      this.updateHeld(film, hands, settings, step, width, height, reducedMotion);
    } else if (film.alive) {
      this.lostHold += step;
      if (this.lostHold < 0.42) {
        this.holdInPlace(film);
      } else {
        this.pop(film, 0.5, true);
      }
    } else if (!both) {
      film.alive = false;
      this.phase = this.particles.length > 0 ? "burst" : "none";
    }

    if (film.retract > 0 || this.particles.length > 0) {
      this.phase = "burst";
      this.stretch = film.alive ? film.stretch : 1;
      this.tension = film.tension;
      if (film.alive || film.retract > 0) {
        this.x = film.cx;
        this.y = film.cy;
      }
    } else if (film.alive) {
      this.stretch = film.stretch;
      this.tension = film.tension;
      this.x = film.cx;
      this.y = film.cy;
      this.phase = "held";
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
    height: number,
    reducedMotion: boolean,
  ): void {
    const left = hands[0].x <= hands[1].x ? hands[0] : hands[1];
    const right = hands[0].x <= hands[1].x ? hands[1] : hands[0];
    const leftContacts = facingContacts(left, right);
    const rightContacts = facingContacts(right, left);
    const leftAnchor = contactCentroid(leftContacts);
    const rightAnchor = contactCentroid(rightContacts);
    const gap = dist(left, right);
    const contactGap = dist(leftAnchor, rightAnchor);
    const palmSpan = Math.max(52, Math.min(left.span, right.span));
    const birthGap = Math.max(palmSpan * 1.28, 104);
    const paired = Math.abs(left.y - right.y) < Math.max(left.span, right.span) * 2.15;
    const holdLimit = Math.max(340, palmSpan * clamp(settings.popStretch, 1.7, 3.2) * 1.72);
    const distinct = dist(left.landmarks[0], right.landmarks[0]) > Math.max(18, palmSpan * 0.12);

    if (this.needsJoin && this.respawnWait <= 0 && contactGap < birthGap) this.needsJoin = false;

    if (!film.alive) {
      if (!this.needsJoin && paired && distinct && contactGap < birthGap && this.respawnWait <= 0) {
        this.spawn(film, left, right, leftAnchor, rightAnchor);
      }
      return;
    }

    if (!paired) {
      this.pop(film, 0.55, true);
      return;
    }

    film.age += dt;
    film.birth = Math.min(1, film.birth + dt / 0.045);
    const born = easeOutCubic(film.birth);
    film.leftContacts = leftContacts;
    film.rightContacts = rightContacts;

    const bob = Math.sin(this.time * Math.PI * 2 * 0.32) * (reducedMotion ? 0.4 : 1.1);
    const contactMidX = (leftAnchor.x + rightAnchor.x) * 0.5;
    const contactMidY = (leftAnchor.y + rightAnchor.y) * 0.5;
    const palmMidX = (left.x + right.x) * 0.5;
    const palmMidY = (left.y + right.y) * 0.5;
    const band = palmBand(left, right);
    const targetX = contactMidX * 0.72 + palmMidX * 0.28;
    const targetY = clamp(contactMidY * 0.46 + palmMidY * 0.54 + bob, band.minY, band.maxY);
    const prevCx = film.cx;
    const prevCy = film.cy;
    film.cx = targetX;
    film.cy = targetY;
    film.vx = (film.cx - prevCx) / Math.max(dt, 0.001);
    film.vy = (film.cy - prevCy) / Math.max(dt, 0.001);

    const reach = Math.max(contactGap * 0.5, gap * 0.42) + palmSpan * 0.06;
    const targetRadius = clamp(reach, palmSpan * 0.32, Math.max(palmSpan * 0.98, contactGap * 0.54 + palmSpan * 0.12)) * born;
    const prevRadius = film.radius;
    const follow = 1 - Math.exp(-dt * (targetRadius < film.radius ? 32 : 28));
    film.radius += (targetRadius - film.radius) * follow;
    film.radiusVel = (film.radius - prevRadius) / Math.max(dt, 0.001);
    film.radius = Math.max(10, film.radius);
    film.shrink = clamp((prevRadius - film.radius) / Math.max(dt, 0.001) / 180, 0, 1);
    film.openness = film.radius;
    film.swirl += dt * (0.35 + film.tension * 1.8);

    this.stepBody(film, left, right, leftAnchor, rightAnchor, settings, dt, reducedMotion);
    this.measure(film, left, right, width, settings);

    const rimSide = Math.min(
      film.cx - film.radius,
      width - (film.cx + film.radius),
      film.cy - film.radius * 0.7,
      height - (film.cy + film.radius * 0.7),
    );
    const overstretched = contactGap > holdLimit || gap > Math.min(width * 0.78, holdLimit * 1.16);
    if (film.age > 0.06 && film.birth > 0.28 && (rimSide < 6 || overstretched)) {
      this.pop(film, 0.62 + film.tension * 0.35, false);
    }
  }

  private spawn(
    film: SoapFilm,
    left: HandPointer,
    right: HandPointer,
    leftAnchor: Landmark,
    rightAnchor: Landmark,
  ): void {
    film.alive = true;
    film.age = 0;
    film.fade = 1;
    film.retract = 0;
    film.hole = 0;
    film.birth = 0;
    const span = Math.max(left.span, right.span);
    film.cx = clamp(
      (leftAnchor.x + rightAnchor.x) * 0.5,
      Math.min(leftAnchor.x, rightAnchor.x) - span * 0.04,
      Math.max(leftAnchor.x, rightAnchor.x) + span * 0.04,
    );
    film.cy = clamp(
      (leftAnchor.y + rightAnchor.y) * 0.5,
      Math.min(leftAnchor.y, rightAnchor.y) - span * 0.08,
      Math.max(leftAnchor.y, rightAnchor.y) + span * 0.06,
    );
    film.vx = 0;
    film.vy = 0;
    film.radius = Math.max(16, Math.min(left.span, right.span) * 0.36);
    film.radiusVel = 22;
    film.openness = film.radius;
    film.tension = 0;
    film.stretch = 1;
    film.shrink = 0;
    film.points = [];
    for (let i = 0; i < CONTOUR; i += 1) {
      const theta = (i / CONTOUR) * Math.PI * 2;
      film.points.push({
        x: film.cx + Math.cos(theta) * film.radius,
        y: film.cy + Math.sin(theta) * film.radius * 0.94,
        vx: 0,
        vy: 0,
        wave: 0,
      });
    }
    film.contour = film.points.map((point) => ({ x: point.x, y: point.y }));
    film.leftAnchorX = leftAnchor.x;
    film.leftAnchorY = leftAnchor.y;
    film.rightAnchorX = rightAnchor.x;
    film.rightAnchorY = rightAnchor.y;
    film.leftContacts = facingContacts(left, right);
    film.rightContacts = facingContacts(right, left);
    this.lastEvent = "spawn";
  }

  private stepBody(
    film: SoapFilm,
    left: HandPointer,
    right: HandPointer,
    leftAnchor: Landmark,
    rightAnchor: Landmark,
    settings: Settings,
    dt: number,
    reducedMotion: boolean,
  ): void {
    const wobble = settings.wobble * (reducedMotion ? 0.28 : 1);
    const gap = dist(leftAnchor, rightAnchor);
    const angle = Math.atan2(rightAnchor.y - leftAnchor.y, rightAnchor.x - leftAnchor.x);
    const stretch = clamp(gap / Math.max(36, film.radius * 1.55), 1, 1.38);
    const rx = film.radius * stretch;
    const ry = film.radius * (1.0 - (stretch - 1) * 0.2);
    const count = film.points.length;
    const handSpeed = Math.hypot(left.vx, left.vy) + Math.hypot(right.vx, right.vy);
    film.wobbleEnergy = clamp(film.wobbleEnergy * Math.exp(-dt * 1.4) + handSpeed * 0.00035, 0.08, 1);
    film.leftAnchorX = leftAnchor.x;
    film.leftAnchorY = leftAnchor.y;
    film.rightAnchorX = rightAnchor.x;
    film.rightAnchorY = rightAnchor.y;

    const steps = dt > 0.028 ? 2 : 1;
    const h = dt / steps;
    for (let step = 0; step < steps; step += 1) {
      for (let i = 0; i < count; i += 1) {
        const point = film.points[i];
        const theta = (i / count) * Math.PI * 2;
        const world = theta + angle;
        const dirX = Math.cos(world);
        const dirY = Math.sin(world);
        const along = dirX * Math.cos(angle) + dirY * Math.sin(angle);
        const breath = 1 + Math.sin(this.time * 1.05 + film.swirl) * 0.016;
        const silky =
          Math.sin(theta * 2 - this.time * 0.85 + film.swirl) * 0.034 +
          Math.sin(theta * 3 + this.time * 0.52) * 0.02 +
          Math.sin(theta * 5 - this.time * 0.31) * 0.01;
        const wrinkle = film.shrink * Math.sin(theta * 8 + this.time * 2.2) * 0.028;
        const wave = (silky + wrinkle) * wobble * (0.7 + film.wobbleEnergy);
        point.wave += (wave * film.radius - point.wave) * Math.min(1, h * 5);

        const kiss = Math.max(0, Math.abs(along) - 0.62) * film.radius * 0.08;
        let tx = film.cx + dirX * (rx * breath + kiss) + Math.cos(world) * point.wave;
        let ty =
          film.cy +
          dirY * ry * breath +
          Math.sin(world) * point.wave +
          Math.max(0, dirY) * film.radius * 0.03;

        if (along < -0.62) {
          const contact = nearestContact(tx, ty, film.leftContacts, leftAnchor);
          const seat = clamp((-along - 0.62) / 0.38, 0, 1);
          tx += (contact.x - tx) * seat * 0.84;
          ty += (contact.y - ty) * seat * 0.84;
        } else if (along > 0.62) {
          const contact = nearestContact(tx, ty, film.rightContacts, rightAnchor);
          const seat = clamp((along - 0.62) / 0.38, 0, 1);
          tx += (contact.x - tx) * seat * 0.84;
          ty += (contact.y - ty) * seat * 0.84;
        }

        if (film.tension > 0.38) {
          const tremor = (film.tension - 0.38) * (reducedMotion ? 1.2 : 3.2);
          tx += Math.sin(this.time * 26 + i * 0.7) * tremor;
          ty += Math.cos(this.time * 23 + i * 0.9) * tremor;
        }

        const snap = Math.abs(along) > 0.55 ? 210 : 96;
        point.vx += (tx - point.x) * snap * h;
        point.vy += (ty - point.y) * snap * h;

        const prev = film.points[(i - 1 + count) % count];
        const next = film.points[(i + 1) % count];
        point.vx += ((prev.x + next.x) * 0.5 - point.x) * 14 * h;
        point.vy += ((prev.y + next.y) * 0.5 - point.y) * 14 * h;

        point.vx *= Math.exp(-h * 8.4);
        point.vy *= Math.exp(-h * 8.4);
        point.x += point.vx * h;
        point.y += point.vy * h;

        const dx = point.x - film.cx;
        const dy = point.y - film.cy;
        const d = Math.hypot(dx, dy) || 1;
        const anchored = Math.abs(along) > 0.48;
        const contact = along < 0
          ? nearestContact(point.x, point.y, film.leftContacts, leftAnchor)
          : nearestContact(point.x, point.y, film.rightContacts, rightAnchor);
        const contactR = dist(contact, { x: film.cx, y: film.cy });
        const minR = film.radius * (anchored ? 0.82 : 0.9);
        const maxR = Math.max(film.radius * (anchored ? 1.18 : 1.08), anchored ? Math.min(Math.max(contactR, film.radius), film.radius * 1.22) : 0);
        if (d < minR || d > maxR) {
          const clamped = clamp(d, minR, maxR);
          point.x = film.cx + (dx / d) * clamped;
          point.y = film.cy + (dy / d) * clamped;
        }
      }
    }

    let minX = Infinity;
    let maxX = -Infinity;
    for (const point of film.points) {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
    }
    let minD = Infinity;
    for (const point of film.points) minD = Math.min(minD, Math.hypot(point.x - film.cx, point.y - film.cy));
    if (
      maxX - minX < film.radius * 1.35 ||
      minD < film.radius * 0.62 ||
      !contourOrdered(film.points, film.cx, film.cy) ||
      !contourEncloses(film.points, film.cx, film.cy)
    ) {
      for (let i = 0; i < count; i += 1) {
        const theta = (i / count) * Math.PI * 2;
        const world = theta + angle;
        film.points[i].x = film.cx + Math.cos(world) * rx;
        film.points[i].y = film.cy + Math.sin(world) * ry;
        film.points[i].vx = 0;
        film.points[i].vy = 0;
      }
    }

    film.restArea = Math.PI * rx * ry;
    film.contour = film.points.map((point) => ({ x: point.x, y: point.y }));
  }

  private measure(film: SoapFilm, left: HandPointer, right: HandPointer, width: number, settings: Settings): void {
    film.area = polygonArea(film.points);
    film.perimeter = polygonPerimeter(film.points);
    const gap = dist(left, right);
    film.stretch = gap / Math.max(40, (left.span + right.span) * 0.7);
    const rim = Math.min(film.cx - film.radius, width - (film.cx + film.radius));
    const edgeBand = width * 0.09;
    const edgeTension = clamp(1 - rim / edgeBand, 0, 1);
    const palmSpan = Math.max(52, Math.min(left.span, right.span));
    const sepLimit = Math.max(340, palmSpan * clamp(settings.popStretch, 1.7, 3.2) * 1.72);
    const sepTension = clamp((gap / sepLimit - 0.7) / 0.3, 0, 1);
    film.tension = Math.max(edgeTension, sepTension);
    film.strain = film.tension;
  }

  private holdInPlace(film: SoapFilm): void {
    film.vx = 0;
    film.vy = 0;
    film.contour = film.points.map((point) => ({ x: point.x, y: point.y }));
  }

  private pop(film: SoapFilm, energy: number, soft: boolean): void {
    if (film.retract > 0) return;
    film.retract = 0.001;
    film.hole = 0;
    let best = 0;
    let bestScore = -1;
    for (let i = 0; i < film.points.length; i += 1) {
      const point = film.points[i];
      const score = Math.hypot(point.x - film.cx, point.y - film.cy);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    film.rupture = best;
    const origin = film.points[best] ?? film;
    film.ruptureAngle = Math.atan2(origin.y - film.cy, origin.x - film.cx);
    this.needsJoin = true;
    this.respawnWait = 0.08;
    this.popEnergy = energy;
    this.lastEvent = "pop";
    this.phase = "burst";
    this.emitRim(film, soft ? 0.35 : 1, energy);
  }

  private advanceRupture(film: SoapFilm, dt: number, width: number, height: number): void {
    film.retract += dt / 0.072;
    film.hole = clamp(film.retract, 0, 1);
    film.tension = Math.max(film.tension, 0.7);
    if (film.hole < 1 && Math.floor(film.hole * 8) !== Math.floor((film.hole - dt / 0.072) * 8)) {
      this.emitRim(film, 0.55, this.popEnergy);
    }
    const pull = Math.min(1, film.hole * 1.15);
    for (const point of film.points) {
      const ang = Math.atan2(point.y - film.cy, point.x - film.cx);
      const delta = Math.abs(wrapAngle(ang - film.ruptureAngle));
      const inHole = delta < film.hole * Math.PI;
      if (inHole) {
        point.x += (film.cx - point.x) * pull * 0.35;
        point.y += (film.cy - point.y) * pull * 0.35;
      }
    }
    film.contour = film.points.map((point) => ({ x: point.x, y: point.y }));
    film.fade = 1 - film.hole;
    if (film.retract >= 1) {
      film.alive = false;
      film.retract = 0;
      film.hole = 0;
      film.contour = [];
    }
    void width;
    void height;
  }

  private emitRim(film: SoapFilm, amount: number, energy: number): void {
    const count = Math.round(18 + amount * 28);
    for (let i = 0; i < count; i += 1) {
      const spread = (Math.random() - 0.5) * film.hole * Math.PI * 1.4;
      const angle = film.ruptureAngle + Math.PI + spread;
      const rim = film.radius * (0.72 + Math.random() * 0.28);
      const speed = 70 + Math.random() * (140 + energy * 160);
      const mist = i % 3 === 0;
      this.particles.push({
        x: film.cx + Math.cos(film.ruptureAngle) * rim * 0.2 + Math.cos(angle) * rim,
        y: film.cy + Math.sin(film.ruptureAngle) * rim * 0.2 + Math.sin(angle) * rim,
        vx: Math.cos(angle) * speed + film.vx * 0.15,
        vy: Math.sin(angle) * speed + film.vy * 0.15 - 20,
        life: 1,
        maxLife: mist ? 0.85 : 0.7 + Math.random() * 0.35,
        size: mist ? 3.5 + Math.random() * 5 : 1.1 + Math.random() * 2.4,
        hue: 190 + Math.random() * 40,
        kind: mist ? "mist" : "droplet",
      });
    }
  }

  private updateParticles(dt: number, height: number): void {
    for (const p of this.particles) {
      p.life -= dt / p.maxLife;
      p.vy += (p.kind === "mist" ? 28 : 220) * dt;
      p.vx *= Math.exp(-dt * 1.1);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y > height + 40) p.life = 0;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }
}

function palmBand(left: HandPointer, right: HandPointer): { minY: number; maxY: number } {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const hand of [left, right]) {
    for (const id of [4, 5, 8, 9, 12, 13, 16, 17, 20]) {
      const point = hand.landmarks[id];
      if (!point) continue;
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }
  }
  if (!Number.isFinite(minY) || !Number.isFinite(maxY)) {
    return { minY: Math.min(left.y, right.y), maxY: Math.max(left.y, right.y) };
  }
  const pad = Math.max(left.span, right.span) * 0.08;
  return { minY: minY - pad, maxY: maxY + pad };
}

function handsShareSkin(a: HandPointer, b: HandPointer): boolean {
  let sum = 0;
  for (let i = 0; i < 21; i += 1) sum += dist(a.landmarks[i], b.landmarks[i]);
  const mean = sum / 21;
  const wrist = dist(a.landmarks[0], b.landmarks[0]);
  const palm = Math.hypot(a.x - b.x, a.y - b.y);
  if (wrist > 18 || palm > 16) return false;
  return mean < 12 || (wrist < 14 && mean < 16);
}

function wrapAngle(value: number): number {
  let angle = value;
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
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
    ruptureAngle: 0,
    hole: 0,
    retract: 0,
    age: 0,
    fade: 1,
    radius: 12,
    radiusVel: 0,
    birth: 0,
    shrink: 0,
    swirl: 0,
    leftAnchorX: 0,
    leftAnchorY: 0,
    rightAnchorX: 0,
    rightAnchorY: 0,
    leftContacts: [],
    rightContacts: [],
  };
}

function nearestContact(
  x: number,
  y: number,
  contacts: Landmark[],
  fallback: Landmark,
): Landmark {
  if (contacts.length === 0) return fallback;
  let best = contacts[0];
  let bestD = Infinity;
  for (const point of contacts) {
    const d = (point.x - x) * (point.x - x) + (point.y - y) * (point.y - y);
    if (d < bestD) {
      bestD = d;
      best = point;
    }
  }
  return best;
}

function contourEncloses(points: { x: number; y: number }[], cx: number, cy: number): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i];
    const b = points[j];
    const crosses = a.y > cy !== b.y > cy && cx < ((b.x - a.x) * (cy - a.y)) / (b.y - a.y + 0.0001) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function contourOrdered(points: { x: number; y: number }[], cx: number, cy: number): boolean {
  if (points.length < 8) return false;
  let prev = Math.atan2(points[0].y - cy, points[0].x - cx);
  let flips = 0;
  for (let i = 1; i <= points.length; i += 1) {
    const point = points[i % points.length];
    const ang = Math.atan2(point.y - cy, point.x - cx);
    let delta = ang - prev;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    if (delta < -0.08) flips += 1;
    prev = ang;
  }
  return flips <= 3;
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
  const film = world.films[0];
  if (film?.alive && film.tension > 0.55) return "The film is thinning. Ease back, or pull to the edge to pop.";
  if (film?.alive) return "Slowly pull your hands apart. Bring them together to shrink the bubble.";
  if (world.phase === "burst") return "The bubble popped. Bring both palms together to make another.";
  const count = Number(hands[0].present) + Number(hands[1].present);
  if (mode === "demo") return "Drag sideways to pull the palms apart. Move toward the edges to pop.";
  if (count < 2) return "Hold both hands up in front of the camera.";
  return "Bring both palms close together until a small bubble forms.";
}
