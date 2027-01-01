import { clamp, expSmooth } from "./math.ts";
import { fillDemoLandmarks } from "./handShape.ts";
import { emptyHand, type HandPointer } from "./types.ts";

type PointerSample = { id: number; x: number; y: number };

function makeHand(x: number, y: number, span: number): HandPointer {
  const hand = emptyHand();
  hand.x = x;
  hand.y = y;
  hand.span = span;
  hand.present = true;
  hand.openness = 0.1;
  fillDemoLandmarks(hand, hand.openness, -0.18);
  return hand;
}

export class DemoHands {
  private active = new Map<number, PointerSample>();
  private hover: PointerSample | null = null;
  private left = makeHand(0, 0, 64);
  private right = emptyHand();
  private ready = false;
  private openness = 0.1;
  private targetOpen = 0.1;
  private dragStartY = 0;
  private dragStartOpen = 0.1;
  private tilt = -0.18;

  get hands(): [HandPointer, HandPointer] {
    return [this.left, this.right];
  }

  reset(width: number, height: number): void {
    const cx = width * 0.5;
    const cy = height * 0.54;
    const span = Math.min(108, Math.max(72, Math.min(width, height) * 0.12));
    this.left = makeHand(cx, cy, span);
    this.right = emptyHand();
    this.active.clear();
    this.hover = { id: -1, x: cx, y: cy };
    this.openness = 0.1;
    this.targetOpen = 0.1;
    this.tilt = -0.18;
    this.ready = true;
  }

  pointerDown(id: number, x: number, y: number): void {
    this.active.set(id, { id, x, y });
    this.hover = { id: -1, x, y };
    if (this.active.size === 1) {
      this.dragStartY = y;
      this.dragStartOpen = this.targetOpen;
    }
  }

  pointerMove(id: number, x: number, y: number): void {
    const existing = this.active.get(id);
    if (existing) {
      existing.x = x;
      existing.y = y;
    }
    this.hover = { id: -1, x, y };
    if (this.active.size === 1 && existing) {
      this.targetOpen = clamp(this.dragStartOpen + (this.dragStartY - y) / 220, 0, 1.35);
    }
  }

  pointerUp(id: number): void {
    this.active.delete(id);
  }

  wheel(deltaY: number): void {
    this.targetOpen = clamp(this.targetOpen - deltaY * 0.0016, 0, 1.35);
  }

  update(width: number, height: number, dt: number): void {
    if (!this.ready) this.reset(width, height);
    const samples = [...this.active.values()];
    this.openness = expSmooth(this.openness, this.targetOpen, dt, 0.08);

    if (samples.length >= 2) {
      this.followPair(samples[0], samples[1], dt);
      return;
    }

    this.right.present = false;
    const anchor = samples[0] ?? this.hover ?? { x: width * 0.5, y: height * 0.54 };
    this.steer(this.left, anchor.x, anchor.y, dt);
    this.tilt = expSmooth(this.tilt, clamp((anchor.x / Math.max(1, width) - 0.5) * 0.7, -0.45, 0.45), dt, 0.18);
    fillDemoLandmarks(this.left, this.openness, this.tilt);
    this.left.openness = this.openness;
  }

  private followPair(a: PointerSample, b: PointerSample, dt: number): void {
    const leftTarget = a.x <= b.x ? a : b;
    const rightTarget = a.x <= b.x ? b : a;
    if (!this.right.present) {
      this.right = makeHand(rightTarget.x, rightTarget.y, this.left.span);
    }
    this.steer(this.left, leftTarget.x, leftTarget.y, dt);
    this.steer(this.right, rightTarget.x, rightTarget.y, dt);
    fillDemoLandmarks(this.left, this.openness, -0.22);
    fillDemoLandmarks(this.right, this.openness, 0.22);
    this.left.openness = this.openness;
    this.right.openness = this.openness;
  }

  private steer(hand: HandPointer, x: number, y: number, dt: number): void {
    const prevX = hand.x;
    const prevY = hand.y;
    hand.x = expSmooth(hand.x, x, dt, 0.05);
    hand.y = expSmooth(hand.y, y, dt, 0.05);
    const inv = 1 / Math.max(dt, 0.001);
    hand.vx = expSmooth(hand.vx, (hand.x - prevX) * inv, dt, 0.04);
    hand.vy = expSmooth(hand.vy, (hand.y - prevY) * inv, dt, 0.04);
    hand.present = true;
  }
}
