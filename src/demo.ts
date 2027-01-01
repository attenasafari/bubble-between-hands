import { clamp, expSmooth } from "./math.ts";
import { fillDemoLandmarks } from "./handShape.ts";
import { emptyHand, type HandPointer } from "./types.ts";

type PointerSample = { id: number; x: number; y: number };

function makeHand(x: number, y: number, span: number, tilt: number): HandPointer {
  const hand = emptyHand();
  hand.x = x;
  hand.y = y;
  hand.span = span;
  hand.present = true;
  hand.openness = 0.85;
  hand.rawX = x;
  hand.rawY = y;
  hand.confidence = 1;
  fillDemoLandmarks(hand, hand.openness, tilt);
  return hand;
}

export class DemoHands {
  private active = new Map<number, PointerSample>();
  private left = makeHand(0, 0, 64, 0.4);
  private right = makeHand(0, 0, 64, -0.4);
  private ready = false;
  private gap = 64;
  private targetGap = 64;
  private cx = 0;
  private cy = 0;
  private dragStartX = 0;
  private dragStartGap = 64;
  private hoverX = 0;
  private hoverY = 0;

  get hands(): [HandPointer, HandPointer] {
    return [this.left, this.right];
  }

  reset(width: number, height: number): void {
    const span = Math.min(78, Math.max(54, Math.min(width, height) * 0.08));
    this.cx = width * 0.5;
    this.cy = height * 0.52;
    this.gap = 64;
    this.targetGap = 64;
    this.left = makeHand(this.cx - this.gap / 2, this.cy, span, 0.55);
    this.right = makeHand(this.cx + this.gap / 2, this.cy, span, -0.55);
    this.active.clear();
    this.hoverX = this.cx;
    this.hoverY = this.cy;
    this.ready = true;
  }

  pointerDown(id: number, x: number, y: number): void {
    this.active.set(id, { id, x, y });
    if (this.active.size === 1) {
      this.dragStartX = x;
      this.dragStartGap = this.targetGap;
    }
  }

  pointerMove(id: number, x: number, y: number): void {
    const existing = this.active.get(id);
    if (existing) {
      existing.x = x;
      existing.y = y;
    }
    this.hoverX = x;
    this.hoverY = y;
    if (this.active.size === 1) {
      this.targetGap = clamp(this.dragStartGap + (x - this.dragStartX) * 1.35, 48, 4000);
    }
  }

  pointerUp(id: number): void {
    this.active.delete(id);
  }

  wheel(_deltaY: number): void {
    // Horizontal drag sets the palm gap. Wheel is unused in the two-hand demo.
  }

  update(width: number, height: number, dt: number): void {
    if (!this.ready) this.reset(width, height);
    const sample = [...this.active.values()][0];
    const followX = sample?.x ?? this.hoverX;
    const followY = sample?.y ?? this.hoverY;
    this.cx = expSmooth(this.cx, followX, dt, 0.08);
    this.cy = expSmooth(this.cy, followY, dt, 0.08);
    this.gap = expSmooth(this.gap, this.targetGap, dt, 0.1);
    const half = this.gap / 2;
    this.steer(this.left, this.cx - half, this.cy, dt);
    this.steer(this.right, this.cx + half, this.cy, dt);
    fillDemoLandmarks(this.left, 0.9, 0.7);
    fillDemoLandmarks(this.right, 0.9, -0.7);
  }

  private steer(hand: HandPointer, x: number, y: number, dt: number): void {
    const prevX = hand.x;
    const prevY = hand.y;
    hand.x = expSmooth(hand.x, x, dt, 0.06);
    hand.y = expSmooth(hand.y, y, dt, 0.06);
    const inv = 1 / Math.max(dt, 0.001);
    hand.vx = expSmooth(hand.vx, (hand.x - prevX) * inv, dt, 0.05);
    hand.vy = expSmooth(hand.vy, (hand.y - prevY) * inv, dt, 0.05);
    hand.rawX = hand.x;
    hand.rawY = hand.y;
    hand.present = true;
  }
}
