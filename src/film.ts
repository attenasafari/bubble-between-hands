import { contactCentroid, facingContacts, handInsideFrame } from "./handShape.ts";
import { clamp, dist } from "./math.ts";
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
  private gapSmooth = 0;
  private unpairedHold = 0;
  private lastGoodGap = 0;
  private lastMidX = 0;
  private lastMidY = 0;
  private lastMidVx = 0;
  private lastMidVy = 0;
  private lastLeftX = 0;
  private lastLeftY = 0;
  private lastRightX = 0;
  private lastRightY = 0;
  private pendingJump = false;
  private pendingMidX = 0;
  private pendingMidY = 0;
  private pendingGap = 0;
  private pendingCount = 0;
  private stretchHold = 0;
  private fading = 0;
  private simAccum = 0;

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
    this.gapSmooth = 0;
    this.unpairedHold = 0;
    this.lastGoodGap = 0;
    this.lastMidX = 0;
    this.lastMidY = 0;
    this.lastMidVx = 0;
    this.lastMidVy = 0;
    this.lastLeftX = 0;
    this.lastLeftY = 0;
    this.lastRightX = 0;
    this.lastRightY = 0;
    this.pendingJump = false;
    this.pendingMidX = 0;
    this.pendingMidY = 0;
    this.pendingGap = 0;
    this.pendingCount = 0;
    this.stretchHold = 0;
    this.fading = 0;
    this.simAccum = 0;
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

    const pairedHands =
      hands[0].present &&
      hands[1].present &&
      handInsideFrame(hands[0], width, height) &&
      handInsideFrame(hands[1], width, height) &&
      !handsShareSkin(hands[0], hands[1]);
    const confident =
      pairedHands && hands[0].confidence >= 0.22 && hands[1].confidence >= 0.22;
    const predicted = confident;
    const film = this.ensureFilm();

    if (film.retract > 0) {
      this.advanceRupture(film, step, width, height);
    } else if (this.fading > 0 && film.alive) {
      if (confident) {
        this.updateHeld(film, hands, settings, step, width, height, reducedMotion, false);
        if (film.retract > 0) {
          this.fading = 0;
        } else if (this.lostHold <= 0 && this.unpairedHold <= 0 && film.alive && !this.pendingJump) {
          this.fading = 0;
          film.fade = 1;
        } else if (film.alive && this.pendingJump) {
          this.freezeFilm(film);
        } else if (film.alive) {
          this.advanceFade(film, step);
        }
      } else {
        this.advanceFade(film, step);
      }
    } else if (confident) {
      this.updateHeld(film, hands, settings, step, width, height, reducedMotion, false);
    } else if (predicted && film.alive) {
      this.lostHold += step;
      if (this.lostHold < 0.4) this.predictHold(film, step, width, height, hands);
      else this.releaseFilm(film);
    } else if (film.alive) {
      this.lostHold += step;
      if (this.lostHold < 0.4) {
        this.predictHold(film, step, width, height, hands);
      } else {
        this.releaseFilm(film);
      }
    } else if (!confident) {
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
    holdSize: boolean,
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
    const holdLimit = Math.max(300, palmSpan * clamp(settings.popStretch, 1.7, 3.2) * 1.28);
    const distinct = dist(left.landmarks[0], right.landmarks[0]) > Math.max(18, palmSpan * 0.12);

    if (this.needsJoin && this.respawnWait <= 0 && contactGap < birthGap) this.needsJoin = false;

    if (!film.alive) {
      if (!this.needsJoin && paired && distinct && contactGap < birthGap && this.respawnWait <= 0) {
        this.spawn(film, left, right, leftAnchor, rightAnchor);
      }
      return;
    }

    if (!paired) {
      this.unpairedHold += dt;
      if (this.unpairedHold < 0.4) this.freezeFilm(film);
      else this.releaseFilm(film);
      return;
    }
    this.unpairedHold = 0;

    const palmMidX = (left.x + right.x) * 0.5;
    const palmMidY = (left.y + right.y) * 0.5;
    const jumpDt = Math.min(0.12, Math.max(dt, this.lostHold + dt));
    const gapJump = this.lastGoodGap > 0 && Math.abs(gap - this.lastGoodGap) > Math.max(48, 1200 * jumpDt, this.lastGoodGap * 0.34);
    const midJump =
      this.lastGoodGap > 0 && Math.hypot(palmMidX - this.lastMidX, palmMidY - this.lastMidY) > Math.max(36, 980 * jumpDt);
    const palmJump =
      this.lastGoodGap > 0 &&
      (Math.hypot(left.x - this.lastLeftX, left.y - this.lastLeftY) > Math.max(40, 1100 * jumpDt) ||
        Math.hypot(right.x - this.lastRightX, right.y - this.lastRightY) > Math.max(40, 1100 * jumpDt));
    if (gapJump || midJump || palmJump) {
      const predictedX = this.lastMidX + this.lastMidVx * Math.min(jumpDt, 0.22);
      const predictedY = this.lastMidY + this.lastMidVy * Math.min(jumpDt, 0.22);
      const nearPredict = Math.hypot(palmMidX - predictedX, palmMidY - predictedY) < Math.max(30, 640 * jumpDt);
      const continuous =
        this.pendingJump &&
        Math.hypot(palmMidX - this.pendingMidX, palmMidY - this.pendingMidY) < Math.max(34, 980 * dt) &&
        Math.abs(gap - this.pendingGap) < Math.max(30, 900 * dt);
      this.pendingCount = continuous ? this.pendingCount + 1 : 1;
      const confirmed = this.pendingCount >= 2;
      if (!nearPredict && !confirmed) {
        this.pendingJump = true;
        this.pendingMidX = palmMidX;
        this.pendingMidY = palmMidY;
        this.pendingGap = gap;
        this.lostHold += dt;
        if (this.fading > 0) this.freezeFilm(film);
        else if (this.lostHold < 0.4) this.predictHold(film, dt, width, height, hands);
        else this.releaseFilm(film);
        return;
      }
    }
    this.pendingJump = false;
    this.pendingCount = 0;
    if (!holdSize) this.lostHold = 0;
    this.lastMidVx = (palmMidX - this.lastMidX) / Math.max(dt, 0.001);
    this.lastMidVy = (palmMidY - this.lastMidY) / Math.max(dt, 0.001);
    this.lastGoodGap = gap;
    this.lastMidX = palmMidX;
    this.lastMidY = palmMidY;
    this.lastLeftX = left.x;
    this.lastLeftY = left.y;
    this.lastRightX = right.x;
    this.lastRightY = right.y;

    film.age += dt;
    film.birth = 1;
    film.leftContacts = leftContacts;
    film.rightContacts = rightContacts;
    film.fade = 1;

    const bob = Math.sin(this.time * Math.PI * 2 * 0.32) * (reducedMotion ? 0.2 : 0.7);
    const maxOffset = Math.max(2, Math.min(5, gap * 0.012));
    const prevCx = film.cx;
    const prevCy = film.cy;
    const targetCx = palmMidX;
    const targetCy = palmMidY + clamp(bob, -maxOffset, maxOffset);
    const shiftX = targetCx - film.cx;
    const shiftY = targetCy - film.cy;
    film.cx = targetCx;
    film.cy = targetCy;
    for (const point of film.points) {
      point.x += shiftX;
      point.y += shiftY;
    }
    film.vx = (film.cx - prevCx) / Math.max(dt, 0.001);
    film.vy = (film.cy - prevCy) / Math.max(dt, 0.001);

    if (this.gapSmooth <= 0) this.gapSmooth = gap;
    this.gapSmooth += clamp(gap - this.gapSmooth, -1400 * dt, 1100 * dt);
    const overlap = palmSpan * 0.03;
    const minRadius = Math.max(16, Math.min(palmSpan * 0.3, this.gapSmooth * 0.46));
    const maxRadius = Math.min(Math.min(width, height) * 0.34, this.gapSmooth * 0.52 + overlap);
    const targetRadius = holdSize
      ? film.radius
      : clamp(this.gapSmooth * 0.5 + overlap, minRadius, Math.max(minRadius, maxRadius));
    const prevRadius = film.radius;
    const sizeDt = Math.min(dt, 1 / 30);
    const growDelta = 460 * sizeDt;
    const shrinkDelta = 1280 * sizeDt;
    const desiredRadius = clamp(targetRadius, minRadius, Math.max(minRadius, maxRadius));
    film.radius += clamp(desiredRadius - film.radius, -shrinkDelta, growDelta);
    const gapCap = Math.max(minRadius, gap * 0.54);
    if (film.radius > gapCap) film.radius += clamp(gapCap - film.radius, -shrinkDelta, 0);
    film.radius = Math.max(14, Math.min(film.radius, Math.min(width, height) * 0.36));
    film.fade = 1;
    film.radiusVel = (film.radius - prevRadius) / Math.max(dt, 0.001);
    film.shrink = clamp((prevRadius - film.radius) / Math.max(dt, 0.001) / 180, 0, 1);
    film.openness = film.radius;
    film.swirl += dt * (0.35 + film.tension * 1.8);

    this.stepBody(film, left, right, leftAnchor, rightAnchor, settings, dt, reducedMotion);
    this.measure(film, left, right, width, settings);

    const rimSide = Math.min(
      film.cx - film.radius * 0.35,
      width - film.cx - film.radius * 0.35,
      film.cy - film.radius * 0.28,
      height - film.cy - film.radius * 0.28,
    );
    const overstretched = contactGap > holdLimit || gap > Math.min(width * 0.78, holdLimit);
    if (rimSide < -6) {
      this.pop(film, 0.7 + film.tension * 0.3, false);
      return;
    }
    if (overstretched || rimSide < 16) this.stretchHold += dt;
    else this.stretchHold = Math.max(0, this.stretchHold - dt * 0.35);
    if (film.age > 0.22 && this.stretchHold > 0.1 && this.fading <= 0) {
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
    film.birth = 1;
    const span = Math.max(left.span, right.span);
    film.cx = (left.x + right.x) * 0.5;
    film.cy = (left.y + right.y) * 0.5;
    void span;
    film.vx = 0;
    film.vy = 0;
    const gap = dist(left, right);
    const palmSpan = Math.max(52, Math.min(left.span, right.span));
    film.radius = clamp(gap * 0.5 + palmSpan * 0.04, Math.max(16, palmSpan * 0.28), Math.max(24, gap * 0.52));
    film.radiusVel = 0;
    this.gapSmooth = gap;
    this.lastGoodGap = gap;
    this.lastMidX = film.cx;
    this.lastMidY = film.cy;
    this.lastMidVx = 0;
    this.lastMidVy = 0;
    this.lastLeftX = left.x;
    this.lastLeftY = left.y;
    this.lastRightX = right.x;
    this.lastRightY = right.y;
    this.fading = 0;
    this.stretchHold = 0;
    this.pendingCount = 0;
    this.simAccum = 0;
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
    film.contour = smoothClosed(film.points);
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
    const gap = dist(left, right);
    const angle = Math.atan2(right.y - left.y, right.x - left.x);
    const rx = Math.min(film.radius, gap * 0.52 + Math.min(left.span, right.span) * 0.05);
    const ry = film.radius * 0.94;
    const count = film.points.length;
    const handSpeed = Math.hypot(left.vx, left.vy) + Math.hypot(right.vx, right.vy);
    film.wobbleEnergy = clamp(film.wobbleEnergy * Math.exp(-dt * 1.4) + handSpeed * 0.00035, 0.08, 1);
    film.leftAnchorX = leftAnchor.x;
    film.leftAnchorY = leftAnchor.y;
    film.rightAnchorX = rightAnchor.x;
    film.rightAnchorY = rightAnchor.y;

    const fixed = 1 / 120;
    this.simAccum = Math.min(this.simAccum + dt, fixed * 8);
    let steps = 0;
    while (this.simAccum >= fixed && steps < 8) {
      this.simAccum -= fixed;
      steps += 1;
      const h = fixed;
      for (let i = 0; i < count; i += 1) {
        const point = film.points[i];
        const theta = (i / count) * Math.PI * 2;
        const world = theta + angle;
        const dirX = Math.cos(world);
        const dirY = Math.sin(world);
        const along = dirX * Math.cos(angle) + dirY * Math.sin(angle);
        const breath = 1 + Math.sin(this.time * 1.05 + film.swirl) * 0.012;
        const silky =
          Math.sin(theta * 2 - this.time * 0.85 + film.swirl) * 0.022 +
          Math.sin(theta * 3 + this.time * 0.52) * 0.012;
        const wrinkle = film.shrink * Math.sin(theta * 6 + this.time * 1.6) * 0.016;
        const wave = (silky + wrinkle) * wobble * (0.7 + film.wobbleEnergy);
        point.wave += (wave * film.radius - point.wave) * Math.min(1, h * 5);

        let tx = film.cx + dirX * rx * breath + Math.cos(world) * point.wave;
        let ty = film.cy + dirY * ry * breath + Math.sin(world) * point.wave;

        if (along < -0.72) {
          const contact = nearestContact(tx, ty, film.leftContacts, leftAnchor);
          const seat = clamp((-along - 0.72) / 0.28, 0, 1);
          tx += (contact.x - tx) * seat * 0.16;
          ty += (contact.y - ty) * seat * 0.16;
        } else if (along > 0.72) {
          const contact = nearestContact(tx, ty, film.rightContacts, rightAnchor);
          const seat = clamp((along - 0.72) / 0.28, 0, 1);
          tx += (contact.x - tx) * seat * 0.16;
          ty += (contact.y - ty) * seat * 0.16;
        }

        const snap = Math.abs(along) > 0.55 ? 120 : 78;
        const ax = clamp((tx - point.x) * snap, -1800, 1800);
        const ay = clamp((ty - point.y) * snap, -1800, 1800);
        point.vx += ax * h;
        point.vy += ay * h;

        const prev = film.points[(i - 1 + count) % count];
        const next = film.points[(i + 1) % count];
        point.vx += clamp(((prev.x + next.x) * 0.5 - point.x) * 18, -900, 900) * h;
        point.vy += clamp(((prev.y + next.y) * 0.5 - point.y) * 18, -900, 900) * h;

        point.vx = clamp(point.vx * Math.exp(-h * 9.2), -360, 360);
        point.vy = clamp(point.vy * Math.exp(-h * 9.2), -360, 360);
        point.x += point.vx * h;
        point.y += point.vy * h;

        const dx = point.x - film.cx;
        const dy = point.y - film.cy;
        const d = Math.hypot(dx, dy) || 1;
        const minR = film.radius * 0.9;
        const maxR = film.radius * 1.08;
        if (d < minR || d > maxR) {
          const clamped = clamp(d, minR, maxR);
          point.x = film.cx + (dx / d) * clamped;
          point.y = film.cy + (dy / d) * clamped;
        }
      }
    }
    if (steps === 0) {
      for (const point of film.points) {
        point.vx *= 0.98;
        point.vy *= 0.98;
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
    const broken =
      !Number.isFinite(film.cx) ||
      !Number.isFinite(film.cy) ||
      !Number.isFinite(film.radius) ||
      film.points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.vx) || !Number.isFinite(point.vy)) ||
      maxX - minX < film.radius * 1.35 ||
      minD < film.radius * 0.62 ||
      !contourOrdered(film.points, film.cx, film.cy) ||
      !contourEncloses(film.points, film.cx, film.cy) ||
      contourSelfIntersects(film.points);
    if (broken) reshapeEllipse(film, rx, ry, angle);

    film.restArea = Math.PI * rx * ry;
    film.contour = smoothClosed(film.points);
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
    const sepLimit = Math.max(300, palmSpan * clamp(settings.popStretch, 1.7, 3.2) * 1.28);
    const sepTension = clamp((gap / sepLimit - 0.7) / 0.3, 0, 1);
    film.tension = Math.max(edgeTension, sepTension);
    film.strain = film.tension;
  }

  private freezeFilm(film: SoapFilm): void {
    film.vx = 0;
    film.vy = 0;
    for (const point of film.points) {
      point.vx = 0;
      point.vy = 0;
    }
    film.contour = smoothClosed(film.points);
  }

  private releaseFilm(film: SoapFilm): void {
    if (film.retract > 0) return;
    if (film.alive && film.radius > 28 && film.age > 0.22) {
      this.pop(film, 0.72, false);
      return;
    }
    this.beginFade(film);
  }

  private beginFade(film: SoapFilm): void {
    if (film.retract > 0 || this.fading > 0) return;
    this.fading = 0.001;
    film.fade = 1;
  }

  private predictHold(film: SoapFilm, dt: number, width: number, height: number, hands?: [HandPointer, HandPointer]): void {
    const step = Math.min(dt, 0.05);
    let dx = clamp(this.lastMidVx * step, -14, 14);
    let dy = clamp(this.lastMidVy * step, -14, 14);
    if (hands) {
      const live = hands[0].present && !hands[1].present ? hands[0] : hands[1].present && !hands[0].present ? hands[1] : null;
      if (live && this.lastGoodGap > 0) {
        const leftDist = Math.hypot(live.x - this.lastLeftX, live.y - this.lastLeftY);
        const rightDist = Math.hypot(live.x - this.lastRightX, live.y - this.lastRightY);
        const lastX = leftDist <= rightDist ? this.lastLeftX : this.lastRightX;
        const lastY = leftDist <= rightDist ? this.lastLeftY : this.lastRightY;
        dx = clamp(live.x - lastX, -18, 18);
        dy = clamp(live.y - lastY, -18, 18);
        if (leftDist <= rightDist) {
          this.lastLeftX = live.x;
          this.lastLeftY = live.y;
        } else {
          this.lastRightX = live.x;
          this.lastRightY = live.y;
        }
      }
    }
    film.cx += dx;
    film.cy += dy;
    for (const point of film.points) {
      point.x += dx;
      point.y += dy;
      point.vx = 0;
      point.vy = 0;
    }
    film.vx = dx / Math.max(step, 0.001);
    film.vy = dy / Math.max(step, 0.001);
    this.lastMidVx *= 0.78;
    this.lastMidVy *= 0.78;
    film.contour = smoothClosed(film.points);
    const rimSide = Math.min(
      film.cx - film.radius * 0.35,
      width - film.cx - film.radius * 0.35,
      film.cy - film.radius * 0.28,
      height - film.cy - film.radius * 0.28,
    );
    if (film.age > 0.22 && rimSide < 16) {
      this.stretchHold += dt;
      if (rimSide < -6 || this.stretchHold > 0.1) this.pop(film, 0.68, false);
    }
  }

  private advanceFade(film: SoapFilm, dt: number): void {
    this.fading += dt / 0.28;
    film.fade = clamp(1 - this.fading, 0, 1);
    this.freezeFilm(film);
    if (this.fading >= 1) {
      this.fading = 0;
      film.alive = false;
      film.fade = 0;
      film.hole = 0;
      film.retract = 0;
      film.contour = [];
      this.needsJoin = true;
      this.respawnWait = 0.28;
      this.lastGoodGap = 0;
      this.phase = this.particles.length > 0 ? "burst" : "none";
    }
  }

  private pop(film: SoapFilm, energy: number, soft: boolean): void {
    if (film.retract > 0) return;
    film.retract = 0.001;
    film.hole = 0;
    film.fade = 1;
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
    this.respawnWait = 0.95;
    this.fading = 0;
    this.lastGoodGap = 0;
    this.popEnergy = energy;
    this.lastEvent = "pop";
    this.phase = "burst";
    this.emitRim(film, soft ? 0.7 : 1, energy);
  }

  private advanceRupture(film: SoapFilm, dt: number, width: number, height: number): void {
    film.retract = Math.min(1.2, film.retract + dt);
    film.hole = clamp(film.retract / 0.16, 0, 1);
    film.tension = Math.max(film.tension, 0.7);
    film.fade = 1;
    if (film.hole < 1 && Math.floor(film.hole * 5) !== Math.floor(Math.max(0, film.hole - dt / 0.16) * 5)) {
      this.emitRim(film, 0.9, this.popEnergy);
    }
    const pull = Math.min(1, film.hole * 1.05);
    for (const point of film.points) {
      const ang = Math.atan2(point.y - film.cy, point.x - film.cx);
      const delta = Math.abs(wrapAngle(ang - film.ruptureAngle));
      const inHole = delta < film.hole * Math.PI;
      if (inHole) {
        const rim = 1 - delta / Math.max(0.001, film.hole * Math.PI);
        point.x += (film.cx - point.x) * pull * 0.22 * rim;
        point.y += (film.cy - point.y) * pull * 0.22 * rim;
      }
    }
    film.contour = smoothClosed(film.points);
    film.fade = 1 - film.hole * 0.08;
    if (film.retract >= 0.24) {
      film.alive = false;
      film.retract = 0;
      film.hole = 0;
      film.fade = 0;
      film.contour = [];
    }
    void width;
    void height;
  }

  private emitRim(film: SoapFilm, amount: number, energy: number): void {
    const count = Math.round(36 + amount * 22);
    const rimAngle = film.ruptureAngle + film.hole * Math.PI;
    for (let i = 0; i < count; i += 1) {
      const spread = (Math.random() - 0.5) * (0.85 + film.hole * 1.8);
      const angle = rimAngle + spread;
      const rim = film.radius * (0.55 + Math.random() * 0.48);
      const speed = 56 + Math.random() * (110 + energy * 140);
      const mist = i % 5 === 0;
      this.particles.push({
        x: film.cx + Math.cos(angle) * rim,
        y: film.cy + Math.sin(angle) * rim,
        vx: Math.cos(angle) * speed + film.vx * 0.08,
        vy: Math.sin(angle) * speed * 0.62 + film.vy * 0.08 - 28,
        life: 1,
        maxLife: mist ? 1.25 + Math.random() * 0.4 : 1.15 + Math.random() * 0.45,
        size: mist ? 16 + Math.random() * 18 : 8.5 + Math.random() * 11,
        hue: 176 + Math.random() * 70,
        kind: mist ? "mist" : "droplet",
      });
    }
  }

  private updateParticles(dt: number, height: number): void {
    for (const p of this.particles) {
      p.life -= dt / p.maxLife;
      p.vy += (p.kind === "mist" ? 46 : 240) * dt;
      p.vx *= Math.exp(-dt * 1.1);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y > height + 40) p.life = 0;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }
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

function reshapeEllipse(film: SoapFilm, rx: number, ry: number, angle: number): void {
  const count = film.points.length;
  for (let i = 0; i < count; i += 1) {
    const theta = (i / count) * Math.PI * 2;
    const world = theta + angle;
    film.points[i].x = film.cx + Math.cos(world) * rx;
    film.points[i].y = film.cy + Math.sin(world) * ry;
    film.points[i].vx = 0;
    film.points[i].vy = 0;
  }
}

function catmullRom(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  p3: { x: number; y: number },
  t: number,
): { x: number; y: number } {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

function smoothClosed(points: { x: number; y: number }[]): ContourPoint[] {
  const count = points.length;
  if (count < 4) return points.map((point) => ({ x: point.x, y: point.y }));
  const out: ContourPoint[] = [];
  const subdiv = 3;
  for (let i = 0; i < count; i += 1) {
    const p0 = points[(i - 1 + count) % count];
    const p1 = points[i];
    const p2 = points[(i + 1) % count];
    const p3 = points[(i + 2) % count];
    for (let step = 0; step < subdiv; step += 1) {
      out.push(catmullRom(p0, p1, p2, p3, step / subdiv));
    }
  }
  return out;
}

function segmentsIntersect(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  d: { x: number; y: number },
): boolean {
  const cross = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const abC = cross(a, b, c);
  const abD = cross(a, b, d);
  const cdA = cross(c, d, a);
  const cdB = cross(c, d, b);
  return abC * abD < 0 && cdA * cdB < 0;
}

function contourSelfIntersects(points: { x: number; y: number }[]): boolean {
  const count = points.length;
  if (count < 8) return true;
  for (let i = 0; i < count; i += 1) {
    const a1 = points[i];
    const a2 = points[(i + 1) % count];
    for (let j = i + 2; j < count; j += 1) {
      if (i === 0 && j === count - 1) continue;
      if (segmentsIntersect(a1, a2, points[j], points[(j + 1) % count])) return true;
    }
  }
  return false;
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
  if (film?.alive && film.hole > 0) return "The bubble popped. Bring both palms together to make another.";
  if (film?.alive && film.tension > 0.55) return "The film is thinning. Ease back, or pull to the edge to pop.";
  if (film?.alive) return "Slowly pull your hands apart. Bring them together to shrink the bubble.";
  if (world.phase === "burst") return "The bubble popped. Bring both palms together to make another.";
  const count = Number(hands[0].present) + Number(hands[1].present);
  if (mode === "demo") return "Drag sideways to pull the palms apart. Move toward the edges to pop.";
  if (count < 2) return "Hold both hands up in front of the camera.";
  return "Bring both palms close together until a small bubble forms.";
}
