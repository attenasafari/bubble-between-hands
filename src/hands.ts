import { FilesetResolver, HandLandmarker, type HandLandmarkerResult, type NormalizedLandmark } from "@mediapipe/tasks-vision";
import { coverMap, dist, OneEuroFilter } from "./math.ts";
import { measureOpenness, palmCenter, palmSize } from "./handShape.ts";
import { emptyHand, type HandPointer, type Landmark } from "./types.ts";

type RawHand = {
  x: number;
  y: number;
  tipX: number;
  tipY: number;
  span: number;
  openness: number;
  landmarks: Landmark[];
  score: number;
  label: string;
};

type SlotFilter = {
  x: OneEuroFilter;
  y: OneEuroFilter;
  tipX: OneEuroFilter;
  tipY: OneEuroFilter;
  span: OneEuroFilter;
  openness: OneEuroFilter;
  landmarks: { x: OneEuroFilter; y: OneEuroFilter }[];
};

function makeSlotFilter(): SlotFilter {
  return {
    x: new OneEuroFilter(8.2, 0.18, 1.0),
    y: new OneEuroFilter(8.2, 0.18, 1.0),
    tipX: new OneEuroFilter(9.0, 0.2, 1.0),
    tipY: new OneEuroFilter(9.0, 0.2, 1.0),
    span: new OneEuroFilter(4.2, 0.05, 1.0),
    openness: new OneEuroFilter(3.6, 0.04, 1.0),
    landmarks: Array.from({ length: 21 }, () => ({
      x: new OneEuroFilter(9.4, 0.22, 1.0),
      y: new OneEuroFilter(9.4, 0.22, 1.0),
    })),
  };
}

function mapLandmarks(
  landmarks: NormalizedLandmark[],
  videoW: number,
  videoH: number,
  canvasW: number,
  canvasH: number,
): Landmark[] {
  return landmarks.map((point) => coverMap(1 - point.x, point.y, videoW, videoH, canvasW, canvasH));
}

function rawFromLandmarks(landmarks: Landmark[], score: number, label: string): RawHand {
  const palm = palmCenter(landmarks);
  const size = palmSize(landmarks);
  return {
    x: palm.x,
    y: palm.y,
    tipX: landmarks[8].x,
    tipY: landmarks[8].y,
    span: Math.max(28, size),
    openness: measureOpenness(landmarks),
    landmarks,
    score,
    label,
  };
}

function plausibleHand(hand: RawHand, canvasW: number, canvasH: number): boolean {
  if (hand.score < 0.46) return false;
  if (hand.span < 22) return false;
  if (hand.x < 4 || hand.y < 4 || hand.x > canvasW - 4 || hand.y > canvasH - 4) return false;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let inside = 0;
  for (const point of hand.landmarks) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
    if (point.x >= -8 && point.y >= -8 && point.x <= canvasW + 8 && point.y <= canvasH + 8) inside += 1;
  }
  if (inside < 12) return false;
  const box = Math.hypot(maxX - minX, maxY - minY);
  if (box < hand.span * 0.7 || box > Math.max(canvasW, canvasH) * 0.78) return false;
  const wrist = hand.landmarks[0];
  let structured = 0;
  for (const tip of [8, 12, 16, 20]) {
    const reach = dist(hand.landmarks[tip], wrist);
    if (reach > hand.span * 0.55 && reach < hand.span * 3.6) structured += 1;
  }
  if (structured < 3) return false;
  let chains = 0;
  for (const base of [5, 9, 13, 17]) {
    const mcp = hand.landmarks[base];
    const pip = hand.landmarks[base + 1];
    const dip = hand.landmarks[base + 2];
    const tip = hand.landmarks[base + 3];
    const bones = dist(mcp, pip) > 3 && dist(pip, dip) > 2.5 && dist(dip, tip) > 2.5;
    const outward = dist(tip, wrist) > dist(mcp, wrist) * 0.9;
    if (bones && outward) chains += 1;
  }
  return chains >= 3;
}

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private cpuLandmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private lastVideoTime = -1;
  private lastRetryAt = 0;
  private detectStamp = 0;
  private slots: [HandPointer, HandPointer] = [emptyHand(), emptyHand()];
  private filters: [SlotFilter, SlotFilter] = [makeSlotFilter(), makeSlotFilter()];
  private lostFor: [number, number] = [0, 0];
  private labels: [string, string] = ["", ""];
  private detectCanvas = document.createElement("canvas");
  private detectCtx: CanvasRenderingContext2D;
  private detectCost = 0.028;
  private lastDetectAt = 0;
  private usingCpu = false;
  private switching = false;
  readonly rawHands: [HandPointer, HandPointer] = [emptyHand(), emptyHand()];
  lastDetectMs = 0;

  constructor() {
    const ctx = this.detectCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Detection canvas unavailable");
    this.detectCtx = ctx;
  }

  get hands(): [HandPointer, HandPointer] {
    return this.slots;
  }

  async start(video: HTMLVideoElement): Promise<void> {
    if (!this.landmarker) {
      const cpuReady = createLandmarker("CPU")
        .then((landmarker) => {
          this.cpuLandmarker = landmarker;
          return landmarker;
        })
        .catch(() => null);
      try {
        this.landmarker = await createLandmarker("GPU");
        this.usingCpu = false;
      } catch {
        this.landmarker = (await cpuReady) ?? (await createLandmarker("CPU"));
        this.usingCpu = true;
      }
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "user",
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });
    video.srcObject = this.stream;
    await video.play();
    this.lastVideoTime = -1;
    this.detectStamp = 0;
    this.slots = [emptyHand(), emptyHand()];
    this.rawHands[0] = emptyHand();
    this.rawHands[1] = emptyHand();
    this.filters = [makeSlotFilter(), makeSlotFilter()];
    this.lostFor = [0, 0];
    this.labels = ["", ""];
    this.detectCost = 0.028;
    this.lastDetectAt = 0;
  }

  stop(video: HTMLVideoElement): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    video.srcObject = null;
    this.slots = [emptyHand(), emptyHand()];
  }

  update(video: HTMLVideoElement, canvasW: number, canvasH: number, dt: number): void {
    if (!this.landmarker || this.switching || video.readyState < 2) {
      this.holdOrPredict(dt);
      return;
    }
    const now = performance.now();
    const sameFrame = video.currentTime === this.lastVideoTime;
    if (sameFrame) {
      this.holdOrPredict(dt);
      return;
    }
    this.lastVideoTime = video.currentTime;
    const bothTracked = this.slots[0].present && this.slots[1].present;
    this.prepareDetectFrame(video, this.usingCpu ? 416 : bothTracked ? 448 : 544);
    const started = performance.now();
    const detectDt = this.lastDetectAt > 0 ? Math.min(0.12, Math.max(dt, (started - this.lastDetectAt) / 1000)) : dt;
    this.lastDetectAt = started;
    this.detectStamp = Math.max(this.detectStamp + 1, started);
    const result = this.landmarker.detectForVideo(this.detectCanvas, this.detectStamp);
    const detectMs = performance.now() - started;
    this.lastDetectMs = detectMs;
    this.detectCost = this.detectCost * 0.72 + (detectMs / 1000) * 0.28;
    if (!this.usingCpu && detectMs > 180) {
      void this.switchToCpu();
    }

    const raw = this.collectHands(result, video, canvasW, canvasH);
    if (raw.length < 2 && now - this.lastRetryAt > 160) {
      this.lastRetryAt = now;
      this.prepareDetectFrame(video, 640);
      this.detectStamp += 1;
      const retry = this.landmarker.detectForVideo(this.detectCanvas, this.detectStamp);
      const extra = this.collectHands(retry, video, canvasW, canvasH);
      if (extra.length > raw.length) {
        raw.length = 0;
        raw.push(...extra);
      }
    }
    this.assign(raw, detectDt);
  }

  private collectHands(
    result: HandLandmarkerResult,
    video: HTMLVideoElement,
    canvasW: number,
    canvasH: number,
  ): RawHand[] {
    const raw: RawHand[] = [];
    const videoW = video.videoWidth || 1280;
    const videoH = video.videoHeight || 720;
    const handed = result.handedness ?? [];
    for (let i = 0; i < result.landmarks.length; i += 1) {
      const category = handed[i]?.[0];
      if (this.skinSupport(result.landmarks[i]) < 0.28) continue;
      const mapped = rawFromLandmarks(
        mapLandmarks(result.landmarks[i], videoW, videoH, canvasW, canvasH),
        category?.score ?? 0.7,
        category?.categoryName ?? "",
      );
      if (plausibleHand(mapped, canvasW, canvasH)) raw.push(mapped);
    }
    raw.sort((a, b) => b.score - a.score);
    const unique: RawHand[] = [];
    for (const hand of raw) {
      const duplicate = unique.some((kept) => handsOverlap(kept, hand));
      if (!duplicate) unique.push(hand);
    }
    return unique;
  }

  private skinSupport(landmarks: NormalizedLandmark[]): number {
    const width = this.detectCanvas.width;
    const height = this.detectCanvas.height;
    if (width < 2 || height < 2) return 1;
    const pixels = this.detectCtx.getImageData(0, 0, width, height).data;
    const ids = [0, 1, 2, 4, 5, 8, 9, 12, 13, 16, 17, 20];
    let hit = 0;
    for (const id of ids) {
      const point = landmarks[id];
      if (!point) continue;
      const x = Math.max(0, Math.min(width - 1, Math.round(point.x * (width - 1))));
      const y = Math.max(0, Math.min(height - 1, Math.round(point.y * (height - 1))));
      const index = (y * width + x) * 4;
      if (skinLike(pixels[index], pixels[index + 1], pixels[index + 2])) hit += 1;
    }
    return hit / ids.length;
  }

  private prepareDetectFrame(video: HTMLVideoElement, width = 480): void {
    const srcW = video.videoWidth || 1280;
    const srcH = video.videoHeight || 720;
    const height = Math.max(2, Math.round((srcH / srcW) * width));
    if (this.detectCanvas.width !== width || this.detectCanvas.height !== height) {
      this.detectCanvas.width = width;
      this.detectCanvas.height = height;
    }
    this.detectCtx.drawImage(video, 0, 0, width, height);
  }

  private async switchToCpu(): Promise<void> {
    if (this.usingCpu || this.switching) return;
    this.switching = true;
    this.usingCpu = true;
    try {
      const next = this.cpuLandmarker ?? (await createLandmarker("CPU"));
      this.cpuLandmarker = next;
      if (this.landmarker && this.landmarker !== next) this.landmarker.close();
      this.landmarker = next;
      this.detectCost = 0.03;
      this.lastDetectMs = 0;
    } catch {
      this.usingCpu = false;
    } finally {
      this.switching = false;
    }
  }

  private assign(raw: RawHand[], dt: number): void {
    const used = new Set<number>();
    for (const slot of [0, 1]) {
      const current = this.slots[slot];
      const other = this.slots[slot === 0 ? 1 : 0];
      let best = -1;
      let bestCost = 1e9;
      for (let i = 0; i < raw.length; i += 1) {
        if (used.has(i)) continue;
        if (other.present && handsOverlap(other, raw[i])) continue;
        let cost = current.present ? meanLandmarkDistance(current, raw[i]) : slot === 0 ? raw[i].x : -raw[i].x;
        if (this.labels[slot] && raw[i].label && this.labels[slot] !== raw[i].label) cost += 70;
        if (raw[i].score < 0.5) cost += 28;
        if (cost < bestCost) {
          bestCost = cost;
          best = i;
        }
      }
      const maxJump = current.present
        ? Math.max(130, Math.hypot(current.vx, current.vy) * Math.max(dt, 0.04) * 2.4 + 70)
        : 1e9;
      if (current.present && best >= 0 && bestCost > maxJump) best = -1;
      if (best >= 0) {
        used.add(best);
        this.follow(slot, raw[best], dt);
        this.lostFor[slot] = 0;
        if (raw[best].label) this.labels[slot] = raw[best].label;
      } else {
        this.lostFor[slot] += dt;
        this.predictSlot(slot, dt);
      }
    }
    this.preventSwap();
    this.rejectCollapsedPair();
  }

  private follow(slot: number, raw: RawHand, dt: number): void {
    const hand = this.slots[slot];
    const filter = this.filters[slot];
    const rawHand = this.rawHands[slot];
    rawHand.x = raw.x;
    rawHand.y = raw.y;
    rawHand.present = true;
    rawHand.landmarks = raw.landmarks.map((point) => ({ x: point.x, y: point.y }));
    rawHand.span = raw.span;
    rawHand.confidence = raw.score;

    if (!hand.present) {
      filter.x.reset(raw.x);
      filter.y.reset(raw.y);
      filter.tipX.reset(raw.tipX);
      filter.tipY.reset(raw.tipY);
      filter.span.reset(raw.span);
      filter.openness.reset(raw.openness);
      for (let i = 0; i < 21; i += 1) {
        filter.landmarks[i].x.reset(raw.landmarks[i].x);
        filter.landmarks[i].y.reset(raw.landmarks[i].y);
        hand.landmarks[i].x = raw.landmarks[i].x;
        hand.landmarks[i].y = raw.landmarks[i].y;
      }
      hand.x = raw.x;
      hand.y = raw.y;
      hand.tipX = raw.tipX;
      hand.tipY = raw.tipY;
      hand.span = raw.span;
      hand.openness = raw.openness;
      hand.vx = 0;
      hand.vy = 0;
    } else {
      const prevX = hand.x;
      const prevY = hand.y;
      hand.x = filter.x.filter(raw.x, dt);
      hand.y = filter.y.filter(raw.y, dt);
      hand.tipX = filter.tipX.filter(raw.tipX, dt);
      hand.tipY = filter.tipY.filter(raw.tipY, dt);
      hand.span = filter.span.filter(raw.span, dt);
      hand.openness = filter.openness.filter(raw.openness, dt);
      for (let i = 0; i < 21; i += 1) {
        hand.landmarks[i].x = filter.landmarks[i].x.filter(raw.landmarks[i].x, dt);
        hand.landmarks[i].y = filter.landmarks[i].y.filter(raw.landmarks[i].y, dt);
      }
      const inv = 1 / Math.max(dt, 0.001);
      hand.vx = hand.vx * 0.42 + (hand.x - prevX) * inv * 0.58;
      hand.vy = hand.vy * 0.42 + (hand.y - prevY) * inv * 0.58;
      const lead = Math.min(0.062, Math.max(0.016, this.detectCost * 0.78 + 0.008));
      hand.x += clampLead(hand.vx * lead, 22);
      hand.y += clampLead(hand.vy * lead, 22);
      hand.tipX += clampLead(filter.tipX.velocity * lead, 26);
      hand.tipY += clampLead(filter.tipY.velocity * lead, 26);
      for (let i = 0; i < 21; i += 1) {
        hand.landmarks[i].x += clampLead(filter.landmarks[i].x.velocity * lead, 26);
        hand.landmarks[i].y += clampLead(filter.landmarks[i].y.velocity * lead, 26);
      }
    }
    hand.rawX = raw.x;
    hand.rawY = raw.y;
    hand.confidence = raw.score;
    hand.present = true;
  }

  private holdOrPredict(dt: number): void {
    void dt;
  }

  private predictSlot(slot: number, dt: number): void {
    const hand = this.slots[slot];
    if (!hand.present) return;
    const other = this.slots[slot === 0 ? 1 : 0];
    const hold = other.present ? 0.11 : 0.08;
    if (this.lostFor[slot] > hold) {
      hand.present = false;
      hand.confidence = 0;
      this.rawHands[slot].present = false;
      return;
    }
    const step = Math.min(dt, 0.04);
    hand.x += hand.vx * step;
    hand.y += hand.vy * step;
    hand.tipX += hand.vx * step;
    hand.tipY += hand.vy * step;
    for (const point of hand.landmarks) {
      point.x += hand.vx * step;
      point.y += hand.vy * step;
    }
    hand.vx *= 0.9;
    hand.vy *= 0.9;
  }

  private preventSwap(): void {
    const left = this.slots[0];
    const right = this.slots[1];
    if (!left.present || !right.present) return;
    if (left.x <= right.x + 12) return;
    const swapHands = this.slots[0];
    this.slots[0] = this.slots[1];
    this.slots[1] = swapHands;
    const swapFilters = this.filters[0];
    this.filters[0] = this.filters[1];
    this.filters[1] = swapFilters;
    const swapRaw = this.rawHands[0];
    this.rawHands[0] = this.rawHands[1];
    this.rawHands[1] = swapRaw;
    const swapLabel = this.labels[0];
    this.labels[0] = this.labels[1];
    this.labels[1] = swapLabel;
  }

  private rejectCollapsedPair(): void {
    const left = this.slots[0];
    const right = this.slots[1];
    if (!left.present || !right.present) return;
    if (!handsOverlap(left, right)) return;
    const drop = left.confidence <= right.confidence ? 0 : 1;
    this.slots[drop].present = false;
    this.slots[drop].confidence = 0;
    this.rawHands[drop].present = false;
    this.lostFor[drop] = 1;
  }
}

function meanLandmarkDistance(
  a: { landmarks: Landmark[] },
  b: { landmarks: Landmark[] },
): number {
  let sum = 0;
  for (let i = 0; i < 21; i += 1) sum += dist(a.landmarks[i], b.landmarks[i]);
  return sum / 21;
}

function handsOverlap(
  a: { x: number; y: number; landmarks: Landmark[] },
  b: { x: number; y: number; landmarks: Landmark[] },
): boolean {
  const mean = meanLandmarkDistance(a, b);
  const wristGap = dist(a.landmarks[0], b.landmarks[0]);
  const palmGap = Math.hypot(a.x - b.x, a.y - b.y);
  if (mean < 18 || (wristGap < 22 && mean < 26)) return true;
  return boxIou(a.landmarks, b.landmarks) > 0.92 && wristGap < 26 && palmGap < 32;
}

function boxIou(a: Landmark[], b: Landmark[]): number {
  const box = (points: Landmark[]) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const point of points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
    return { minX, minY, maxX, maxY };
  };
  const left = box(a);
  const right = box(b);
  const ix = Math.max(0, Math.min(left.maxX, right.maxX) - Math.max(left.minX, right.minX));
  const iy = Math.max(0, Math.min(left.maxY, right.maxY) - Math.max(left.minY, right.minY));
  const inter = ix * iy;
  const areaA = Math.max(1, (left.maxX - left.minX) * (left.maxY - left.minY));
  const areaB = Math.max(1, (right.maxX - right.minX) * (right.maxY - right.minY));
  return inter / (areaA + areaB - inter);
}

function clampLead(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, value));
}

function skinLike(r: number, g: number, b: number): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  if (y < 28 || y > 246) return false;
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  if (r > 208 && g > 198 && b > 188 && chroma < 30) return false;
  if (y < 36 && chroma < 18) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cr > 134 && cr < 180 && cb > 78 && cb < 132 && r >= g + 4 && r >= b + 12;
}

function publicAsset(path: string): string {
  const base = import.meta.env.BASE_URL || "./";
  return new URL(path, new URL(base, document.baseURI)).href;
}

async function createLandmarker(delegate: "GPU" | "CPU"): Promise<HandLandmarker> {
  const vision = await FilesetResolver.forVisionTasks(publicAsset("mediapipe/wasm"));
  return await HandLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: publicAsset("models/hand_landmarker.task"),
      delegate,
    },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.46,
    minHandPresenceConfidence: 0.42,
    minTrackingConfidence: 0.42,
  });
}
