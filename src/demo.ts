import { dist, expSmooth } from "./math.ts";
import type { HandPointer } from "./types.ts";

type PointerSample = { id: number; x: number; y: number };

function makeHand(x: number, y: number): HandPointer {
  return { x, y, vx: 0, vy: 0, present: true, tipX: x, tipY: y - 18, span: 54 };
}

export class DemoHands {
  private active = new Map<number, PointerSample>();
  private hover: PointerSample | null = null;
  private left = makeHand(0, 0);
  private right = makeHand(0, 0);
  private dragging = false;
  private dragStart = { x: 0, y: 0 };
  private gap = 110;
  private holdGap = 110;
  private ready = false;

  get hands(): [HandPointer, HandPointer] {
    return [this.left, this.right];
  }

  reset(width: number, height: number): void {
    const cx = width * 0.5;
    const cy = height * 0.52;
    this.holdGap = Math.min(210, Math.max(128, Math.min(width, height) * 0.22));
    this.gap = this.holdGap;
    this.left = makeHand(cx - this.holdGap / 2, cy);
    this.right = makeHand(cx + this.holdGap / 2, cy);
    this.dragging = false;
    this.active.clear();
    this.hover = { id: -1, x: cx, y: cy };
    this.ready = true;
  }

  pointerDown(id: number, x: number, y: number): void {
    this.active.set(id, { id, x, y });
    this.hover = { id: -1, x, y };
    if (this.active.size === 1) {
      this.dragging = true;
      this.dragStart = { x, y };
    }
  }

  pointerMove(id: number, x: number, y: number): void {
    const existing = this.active.get(id);
    if (existing) {
      existing.x = x;
      existing.y = y;
    }
    this.hover = { id: -1, x, y };
  }

  pointerUp(id: number): void {
    this.active.delete(id);
    if (this.active.size === 0) this.dragging = false;
  }

  update(width: number, height: number, dt: number): void {
    if (!this.ready) this.reset(width, height);
    const samples = [...this.active.values()];

    if (samples.length >= 2) {
      this.followPair(samples[0], samples[1], dt);
      return;
    }

    const anchor = samples[0] ?? this.hover ?? { x: width * 0.5, y: height * 0.52 };
    if (this.dragging && samples.length === 1) {
      this.gap = this.holdGap + dist(anchor, this.dragStart) * 1.35;
    } else {
      this.gap = expSmooth(this.gap, this.holdGap, dt, 0.12);
    }

    const cx = expSmooth((this.left.x + this.right.x) / 2, anchor.x, dt, 0.06);
    const cy = expSmooth((this.left.y + this.right.y) / 2, anchor.y, dt, 0.06);
    const half = this.gap / 2;
    this.steer(this.left, cx - half, cy, dt);
    this.steer(this.right, cx + half, cy, dt);
  }

  private followPair(a: PointerSample, b: PointerSample, dt: number): void {
    const leftTarget = a.x <= b.x ? a : b;
    const rightTarget = a.x <= b.x ? b : a;
    this.steer(this.left, leftTarget.x, leftTarget.y, dt);
    this.steer(this.right, rightTarget.x, rightTarget.y, dt);
    this.gap = dist(this.left, this.right);
  }

  private steer(hand: HandPointer, x: number, y: number, dt: number): void {
    const prevX = hand.x;
    const prevY = hand.y;
    hand.x = expSmooth(hand.x, x, dt, 0.045);
    hand.y = expSmooth(hand.y, y, dt, 0.045);
    const inv = 1 / Math.max(dt, 0.001);
    hand.vx = expSmooth(hand.vx, (hand.x - prevX) * inv, dt, 0.04);
    hand.vy = expSmooth(hand.vy, (hand.y - prevY) * inv, dt, 0.04);
    hand.tipX = hand.x;
    hand.tipY = hand.y - 16;
    hand.present = true;
  }
}
