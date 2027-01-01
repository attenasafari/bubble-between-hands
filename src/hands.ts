import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from "@mediapipe/tasks-vision";
import { coverMap, dist, OneEuroFilter } from "./math.ts";
import { measureOpenness, palmCenter, palmSize } from "./handShape.ts";
import { emptyHand, type HandPointer, type Landmark } from "./types.ts";

type DetectedHand = {
  landmarks: NormalizedLandmark[];
  score: number;
  label: string;
};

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
    x: new OneEuroFilter(42.0, 1.55, 1.0),
    y: new OneEuroFilter(42.0, 1.55, 1.0),
    tipX: new OneEuroFilter(46.0, 1.65, 1.0),
    tipY: new OneEuroFilter(46.0, 1.65, 1.0),
    span: new OneEuroFilter(14.0, 0.32, 1.0),
    openness: new OneEuroFilter(10.0, 0.22, 1.0),
    landmarks: Array.from({ length: 21 }, () => ({
      x: new OneEuroFilter(48.0, 1.7, 1.0),
      y: new OneEuroFilter(48.0, 1.7, 1.0),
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

function plausibleReason(hand: RawHand, canvasW: number, canvasH: number): string {
  if (hand.score < 0.28) return "score";
  const minSpan = hand.score >= 0.7 ? 20 : 26;
  if (hand.span < minSpan || hand.span > Math.min(canvasW, canvasH) * 0.86) return `span${Math.round(hand.span)}`;
  const oobX = Math.max(72, hand.span * 0.85);
  const oobY = Math.max(64, hand.span * 0.85);
  if (hand.x < -oobX || hand.y < -oobY || hand.x > canvasW + oobX || hand.y > canvasH + oobY) return "oob";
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
    if (point.x >= -36 && point.y >= -36 && point.x <= canvasW + 36 && point.y <= canvasH + 36) inside += 1;
  }
  if (inside < 8) return "inside";
  const box = Math.hypot(maxX - minX, maxY - minY);
  if (box < hand.span * 0.55 || box > Math.max(canvasW, canvasH) * 1.15) return `box${Math.round(box)}`;
  const palmWidth = dist(hand.landmarks[5], hand.landmarks[17]);
  const palmMin = hand.score >= 0.55 ? 0.06 : 0.18;
  const palmMax = hand.score >= 0.55 ? 5.4 : 3.6;
  if (palmWidth < hand.span * palmMin || palmWidth > hand.span * palmMax) return `palm${palmWidth.toFixed(0)}`;
  const wrist = hand.landmarks[0];
  let structured = 0;
  for (const tip of [8, 12, 16, 20]) {
    const reach = dist(hand.landmarks[tip], wrist);
    if (reach > hand.span * 0.28 && reach < hand.span * 4.6) structured += 1;
  }
  if (structured < (hand.score >= 0.7 ? 1 : 2)) return `struct${structured}`;
  let chains = 0;
  const boneMin = Math.max(1.4, hand.span * 0.022);
  for (const base of [5, 9, 13, 17]) {
    const mcp = hand.landmarks[base];
    const pip = hand.landmarks[base + 1];
    const dip = hand.landmarks[base + 2];
    const tip = hand.landmarks[base + 3];
    const bones = dist(mcp, pip) > boneMin && dist(pip, dip) > boneMin * 0.7 && dist(dip, tip) > boneMin * 0.7;
    const outward = dist(tip, wrist) > dist(mcp, wrist) * 0.72;
    if (bones && outward) chains += 1;
  }
  if (hand.score >= 0.72) return structured >= 1 || chains >= 1 ? "" : `chain${chains}`;
  return chains >= (hand.score >= 0.62 ? 1 : 2) ? "" : `chain${chains}`;
}

type PendingDetect = {
  id: number;
  canvasW: number;
  canvasH: number;
  videoW: number;
  videoH: number;
  region: { x: number; y: number; w: number; h: number };
  detectDt: number;
  recovery: boolean;
  image: boolean;
};

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private worker: Worker | null = null;
  private stream: MediaStream | null = null;
  private lastVideoTime = -1;
  private lastRetryAt = 0;
  private detectStamp = 0;
  private slots: [HandPointer, HandPointer] = [emptyHand(), emptyHand()];
  private filters: [SlotFilter, SlotFilter] = [makeSlotFilter(), makeSlotFilter()];
  private lostFor: [number, number] = [0, 0];
  private labels: [string, string] = ["", ""];
  private lastSeen: [{ x: number; y: number; span: number } | null, { x: number; y: number; span: number } | null] = [
    null,
    null,
  ];
  private pairRel: [{ x: number; y: number; landmarks: Landmark[] } | null, { x: number; y: number; landmarks: Landmark[] } | null] = [
    null,
    null,
  ];
  private rawVel: [{ x: number; y: number }, { x: number; y: number }] = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ];
  private prevRaw: [{ x: number; y: number } | null, { x: number; y: number } | null] = [null, null];
  private detectCanvas = document.createElement("canvas");
  private detectCtx: CanvasRenderingContext2D;
  private detectCost = 0.028;
  private lastDetectAt = 0;
  private detectStartedAt = 0;
  private detectCaptureAt = 0;
  private detectBusy = false;
  private detectSeq = 0;
  private pending: PendingDetect | null = null;
  private lastRaw: RawHand[] = [];
  private lastRawAt = 0;
  private recoverNext = false;
  private hadPair = false;
  private detectCount = 0;
  private lastVideoW = 1280;
  private lastVideoH = 720;
  private offSkinFor: [number, number] = [0, 0];
  readonly rawHands: [HandPointer, HandPointer] = [emptyHand(), emptyHand()];
  lastDetectMs = 0;
  lastRawCount = 0;
  lastReject = "";
  detectMode: "image" | "video" = "image";
  detectDelegate = "unknown";
  lastRegion = { x: 0, y: 0, w: 1, h: 1 };
  lastFound: { x: number; y: number; score: number; n: number }[] = [];
  detectLog: Record<string, unknown>[] = [];
  private canvasW = 1280;
  private canvasH = 720;

  constructor() {
    const ctx = this.detectCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Detection canvas unavailable");
    this.detectCtx = ctx;
  }

  get hands(): [HandPointer, HandPointer] {
    return this.slots;
  }

  async start(video: HTMLVideoElement): Promise<void> {
    if (!this.worker && !this.landmarker) {
      const ready = await this.startWorker();
      if (!ready) this.landmarker = await pickLandmarker();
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
    this.lastSeen = [null, null];
    this.pairRel = [null, null];
    this.rawVel = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ];
    this.prevRaw = [null, null];
    this.detectCost = 0.028;
    this.lastDetectAt = 0;
    this.detectStartedAt = 0;
    this.detectBusy = false;
    this.pending = null;
    this.lastRaw = [];
    this.lastRawAt = 0;
    this.recoverNext = false;
    this.hadPair = false;
    this.detectCount = 0;
    this.offSkinFor = [0, 0];
    this.fullSkinPixels = null;
  }

  stop(video: HTMLVideoElement): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    video.srcObject = null;
    this.slots = [emptyHand(), emptyHand()];
  }

  update(video: HTMLVideoElement, canvasW: number, canvasH: number, dt: number): void {
    this.canvasW = canvasW;
    this.canvasH = canvasH;
    if ((!this.landmarker && !this.worker) || video.readyState < 2) {
      this.lockOrPredict(dt);
      return;
    }

    if (this.detectBusy && this.detectStartedAt > 0 && performance.now() - this.detectStartedAt > 700) {
      this.detectBusy = false;
      this.pending = null;
    }

    const newFrame = video.currentTime !== this.lastVideoTime;
    const due = performance.now() - this.lastDetectAt > 42;
    if (newFrame || due) {
      this.lastVideoTime = video.currentTime;
      if (this.worker) this.queueWorkerDetect(video, canvasW, canvasH, dt);
      else this.runSyncDetect(video, canvasW, canvasH, dt);
    }

    this.lockOrPredict(dt);
    this.dropOffscreen(canvasW, canvasH);
  }

  private async startWorker(): Promise<boolean> {
    try {
      const worker = new Worker(new URL("./handWorker.ts", import.meta.url), { type: "module" });
      const ready = await new Promise<boolean>((resolve) => {
        const timer = window.setTimeout(() => resolve(false), 20000);
        worker.onmessage = (event: MessageEvent<{ type: string; delegate?: string; mode?: string }>) => {
          if (event.data?.type === "ready") {
            this.detectDelegate = event.data.delegate ?? "unknown";
            this.detectMode = event.data.mode === "video" ? "video" : "image";
            window.clearTimeout(timer);
            resolve(true);
          } else if (event.data?.type === "error") {
            console.error("hand worker init failed", event.data);
            window.clearTimeout(timer);
            resolve(false);
          }
        };
        worker.onerror = (event) => {
          console.error("hand worker error", event.message, event.filename, event.lineno);
          window.clearTimeout(timer);
          resolve(false);
        };
        const detectMode = new URLSearchParams(location.search).get("detect") === "video" ? "video" : "image";
        this.detectMode = detectMode;
        worker.postMessage({
          type: "init",
          wasm: publicAsset("mediapipe/wasm"),
          model: publicAsset("models/hand_landmarker.task"),
          mode: detectMode,
        });
      });
      if (!ready) {
        worker.terminate();
        return false;
      }
      worker.onmessage = (event: MessageEvent<{ type: string; id?: number; detectMs?: number; hands?: DetectedHand[] }>) => {
        this.onWorkerMessage(event.data);
      };
      worker.onerror = () => {
        this.detectBusy = false;
        this.pending = null;
      };
      this.worker = worker;
      return true;
    } catch (error) {
      console.error("hand worker start threw", error);
      this.worker = null;
      return false;
    }
  }

  private queueWorkerDetect(video: HTMLVideoElement, canvasW: number, canvasH: number, dt: number): void {
    if (!this.worker || this.detectBusy) return;
    const bothTracked = this.slots[0].present && this.slots[1].present;
    const missingSecond = (this.slots[0].present || this.slots[1].present) && !bothTracked;
    const retryGap = missingSecond || this.slotsNeedRedetect() ? 70 : 110;
    this.detectCount += 1;
    const missing = !(this.slots[0].present && this.slots[1].present) || this.lastRawCount < 2;
    const recovery = (this.recoverNext || this.slotsNeedRedetect() || missing) && performance.now() - this.lastRetryAt > retryGap;
    this.cacheFullSkin(video);
    const useRecovery = recovery && this.recoverPass % 2 === 1 && this.lastRawCount < 2;
    if (useRecovery) {
      this.lastRetryAt = performance.now();
      this.prepareRecoveryFrame(video, canvasW, canvasH);
    } else {
      if (recovery) {
        this.lastRetryAt = performance.now();
        this.recoverPass += 1;
      }
      this.prepareDetectFrame(video, this.detectWidth(bothTracked));
    }
    this.cacheDetectPixels();
    const started = performance.now();
    const detectDt = this.lastDetectAt > 0 ? Math.min(0.25, Math.max(dt, (started - this.lastDetectAt) / 1000)) : dt;
    this.lastDetectAt = started;
    this.detectStamp = Math.max(this.detectStamp + 1, started);
    this.detectSeq += 1;
    const region =
      this.cropMap.w !== 1 || this.cropMap.h !== 1 || this.cropMap.x !== 0 || this.cropMap.y !== 0
        ? this.cropMap
        : this.padMap;
    this.lastVideoW = video.videoWidth || 1280;
    this.lastVideoH = video.videoHeight || 720;
    this.pending = {
      id: this.detectSeq,
      canvasW,
      canvasH,
      videoW: this.lastVideoW,
      videoH: this.lastVideoH,
      region: { ...region },
      detectDt,
      recovery: useRecovery,
      image: useRecovery,
    };
    this.detectBusy = true;
    this.detectStartedAt = performance.now();
    this.detectCaptureAt = this.detectStartedAt;
    const stamp = this.detectStamp;
    const id = this.detectSeq;
    void createImageBitmap(this.detectCanvas)
      .then((bitmap) => {
        if (!this.worker) {
          bitmap.close();
          this.detectBusy = false;
          return;
        }
        this.worker.postMessage({ type: "detect", id, stamp, bitmap, image: this.pending?.image === true }, [bitmap]);
      })
      .catch(() => {
        this.detectBusy = false;
      });
  }

  private onWorkerMessage(message: { type: string; id?: number; detectMs?: number; hands?: DetectedHand[] }): void {
    if (message.type === "error") {
      if (!message.id || !this.pending || message.id === this.pending.id) {
        this.detectBusy = false;
        this.pending = null;
      }
      return;
    }
    if (message.type !== "result" || !this.pending || message.id !== this.pending.id) return;
    const pending = this.pending;
    this.pending = null;
    this.detectBusy = false;
    this.lastDetectMs = message.detectMs ?? 0;
    this.detectCost = this.detectCost * 0.72 + (this.lastDetectMs / 1000) * 0.28;
    const detected = message.hands ?? [];
    this.lastRegion = { ...pending.region };
    this.lastFound = detected.map((hand) => {
      const wrist = hand.landmarks[0];
      return { x: wrist?.x ?? 0, y: wrist?.y ?? 0, score: hand.score, n: detected.length };
    });
    const found = this.collectHands(detected, pending.videoW, pending.videoH, pending.canvasW, pending.canvasH, pending.region);
    const fresh = performance.now() - this.lastRawAt < 90;
    let raw = found.slice(0, 2);
    if (raw.length < 2 && fresh) {
      const held = this.lastRaw.filter(
        (hand) =>
          hand.score >= 0.78 &&
          !this.clothGhost(hand) &&
          !this.fabricGhost(hand) &&
          (this.rawSkin(hand) >= 0.18 || hand.score >= 0.92),
      );
      for (const hand of held) {
        if (raw.length >= 2) break;
        if (!raw.some((kept) => handsOverlap(kept, hand))) raw.push(hand);
      }
    }
    this.lastRaw = raw;
    this.lastRawCount = raw.length;
    this.lastRawAt = performance.now();
    this.detectLog.push({
      region: { ...pending.region },
      found: detected.map((hand) => ({
        score: Number(hand.score.toFixed(2)),
        x: Number((hand.landmarks[0]?.x ?? 0).toFixed(3)),
        y: Number((hand.landmarks[0]?.y ?? 0).toFixed(3)),
      })),
      kept: raw.map((hand) => ({ x: Math.round(hand.x), y: Math.round(hand.y), score: Number(hand.score.toFixed(2)) })),
      reject: this.lastReject,
    });
    if (this.detectLog.length > 40) this.detectLog.shift();
    this.recoverNext = raw.length < 2 || this.rawNeedsRedetect(raw);
    this.assign(raw, pending.detectDt);
    this.dropOffSkin();
  }

  private prepareRecoveryFrame(video: HTMLVideoElement, canvasW: number, canvasH: number): void {
    const pass = this.recoverPass % 6;
    this.recoverPass += 1;
    const anchor = this.slots[0].present ? this.slots[0] : this.slots[1].present ? this.slots[1] : this.lastRaw[0];
    if (pass === 0 || !anchor) this.prepareDetectFrame(video, 880);
    else if (pass === 1) this.preparePaddedFrame(video, 720, 0.16);
    else if (pass === 2) this.prepareBottomCrop(video, 680);
    else if (pass === 3) this.prepareSideCrop(video, "left", 640);
    else if (pass === 4) this.prepareSideCrop(video, "right", 640);
    else this.prepareNeighborCrop(video, anchor, canvasW, canvasH, 640);
  }

  private collectHands(
    detected: DetectedHand[],
    videoW: number,
    videoH: number,
    canvasW: number,
    canvasH: number,
    region: { x: number; y: number; w: number; h: number } = { x: 0, y: 0, w: 1, h: 1 },
  ): RawHand[] {
    const raw: RawHand[] = [];
    const rejects: string[] = [];
    for (const hand of detected) {
      const landmarks = remapLandmarks(hand.landmarks, region);
      const tracked = this.slots[0].present || this.slots[1].present;
      const missingSecond = tracked && !(this.slots[0].present && this.slots[1].present);
      const skinNeed = missingSecond ? 0.12 : tracked ? 0.14 : 0.2;
      const palmNeed = missingSecond ? 0.12 : tracked ? 0.14 : 0.22;
      const boxNeed = missingSecond ? 0.04 : tracked ? 0.05 : 0.08;
      const skin = this.skinSupport(hand.landmarks);
      const palm = this.palmSkin(hand.landmarks);
      const box = this.boxSkin(hand.landmarks);
      const mapped = rawFromLandmarks(
        mapLandmarks(landmarks, videoW, videoH, canvasW, canvasH),
        hand.score,
        hand.label,
      );
      const frameSkin = this.rawSkin(mapped);
      const skinOk = skin >= skinNeed && palm >= palmNeed && box >= boxNeed && frameSkin >= 0.16;
      const shapeWhy = plausibleReason(mapped, canvasW, canvasH);
      const skinTrusted = hand.score >= 0.55 && skin >= 0.42 && palm >= 0.34;
      const plausible = shapeWhy === "" || (skinTrusted && !shapeWhy.startsWith("oob") && !shapeWhy.startsWith("inside"));
      const compact = compactHand(mapped) || hand.score >= 0.7 || skinTrusted;
      const nearTrack = this.nearTrackedHand(mapped);
      const confident = hand.score >= 0.58 && plausible && compact;
      const face = this.faceLike(mapped, canvasW, canvasH);
      const tinyGhost = mapped.span < 36 && mapped.y > canvasH * 0.9 && !nearTrack && hand.score < 0.7;
      const wallGhost = !confident && !nearTrack && palm < 0.08 && skin < 0.08 && hand.score < 0.7;
      const cloth = this.clothSupport(mapped);
      const pale = this.paleSupport(mapped);
      const fabric = this.fabricGhost(mapped);
      const clothGhost = fabric || ((cloth >= 0.62 || pale >= 0.72) && this.palmWarmth(mapped) < 0.45 && !nearTrack);
      const trusted = skinOk || nearTrack || (confident && cloth < 0.42 && pale < 0.46);
      if (trusted && plausible && compact && !face && !tinyGhost && !wallGhost && !clothGhost) raw.push(mapped);
      else {
        rejects.push(
          `${hand.score.toFixed(2)}:${skinOk ? "skin" : "noskin"}:${plausible ? "ok" : shapeWhy}:${compact ? "c" : "loose"}:${face ? "face" : "nf"}:${fabric ? "fab" : "ok"}:sk${skin.toFixed(2)}:${Math.round(mapped.x)},${Math.round(mapped.y)}`,
        );
      }
    }
    raw.sort((a, b) => b.score - a.score);
    const unique: RawHand[] = [];
    for (const hand of raw) {
      const duplicate = unique.some((kept) => handsOverlap(kept, hand));
      if (!duplicate) unique.push(hand);
      if (unique.length >= 2) break;
    }
    this.lastReject = `in ${detected.length} keep ${unique.length} ${rejects.join(" | ")}`;
    return unique;
  }

  private runSyncDetect(video: HTMLVideoElement, canvasW: number, canvasH: number, dt: number): void {
    if (!this.landmarker) return;
    const bothTracked = this.slots[0].present && this.slots[1].present;
    this.cacheFullSkin(video);
    this.prepareDetectFrame(video, this.detectWidth(bothTracked));
    this.lastVideoW = video.videoWidth || 1280;
    this.lastVideoH = video.videoHeight || 720;
    const started = performance.now();
    const detectDt = this.lastDetectAt > 0 ? Math.min(0.25, Math.max(dt, (started - this.lastDetectAt) / 1000)) : dt;
    this.lastDetectAt = started;
    this.detectStamp = Math.max(this.detectStamp + 1, started);
    const result = this.landmarker.detectForVideo(this.detectCanvas, this.detectStamp);
    const detectMs = performance.now() - started;
    this.lastDetectMs = detectMs;
    this.detectCost = this.detectCost * 0.72 + (detectMs / 1000) * 0.28;
    this.cacheDetectPixels();
    const detected: DetectedHand[] = result.landmarks.map((landmarks, index) => {
      const category = result.handedness[index]?.[0];
      return { landmarks, score: category?.score ?? 0.7, label: category?.categoryName ?? "" };
    });
    let raw = this.collectHands(detected, video.videoWidth || 1280, video.videoHeight || 720, canvasW, canvasH);
    const holdingBoth = this.slots[0].present && this.slots[1].present;
    const missingSecond = (this.slots[0].present || this.slots[1].present) && !holdingBoth;
    const retryGap = missingSecond ? 180 : 320;
    if (raw.length < 2 && !holdingBoth && performance.now() - this.lastRetryAt > retryGap) {
      this.lastRetryAt = performance.now();
      raw = this.recoverOnMain(video, canvasW, canvasH, raw);
    }
    this.lastRaw = raw;
    this.lastRawCount = raw.length;
    this.lastRawAt = performance.now();
    this.recoverNext = raw.length < 2 || this.rawNeedsRedetect(raw);
    this.assign(raw, detectDt);
    this.dropOffSkin();
  }

  private recoverOnMain(
    video: HTMLVideoElement,
    canvasW: number,
    canvasH: number,
    current: RawHand[],
  ): RawHand[] {
    if (!this.landmarker) return current;
    const pass = this.recoverPass % 5;
    this.recoverPass += 1;
    if (pass === 0 || current.length === 0) this.prepareDetectFrame(video, 960);
    else if (pass === 1) this.preparePaddedFrame(video, 720, 0.16);
    else if (pass === 2) this.prepareBottomCrop(video, 720);
    else if (pass === 3) this.prepareInsetFrame(video, 720, 0.12);
    else {
      const anchor = current[0];
      const side = !anchor || anchor.x < canvasW * 0.5 ? "left" : "right";
      this.prepareSideCrop(video, side, 640);
    }
    this.detectStamp = Math.max(this.detectStamp + 1, performance.now());
    const result = this.landmarker.detectForVideo(this.detectCanvas, this.detectStamp);
    this.cacheDetectPixels();
    const detected: DetectedHand[] = result.landmarks.map((landmarks, index) => {
      const category = result.handedness[index]?.[0];
      return { landmarks, score: category?.score ?? 0.7, label: category?.categoryName ?? "" };
    });
    const region =
      this.cropMap.w !== 1 || this.cropMap.h !== 1 || this.cropMap.x !== 0 || this.cropMap.y !== 0
        ? this.cropMap
        : this.padMap;
    return mergeHands([
      ...current,
      ...this.collectHands(detected, video.videoWidth || 1280, video.videoHeight || 720, canvasW, canvasH, region),
    ]);
  }

  private detectPixels: Uint8ClampedArray | null = null;
  private fullSkinPixels: Uint8ClampedArray | null = null;
  private fullSkinW = 0;
  private fullSkinH = 0;
  private skinCanvas = document.createElement("canvas");
  private skinCtx: CanvasRenderingContext2D | null = this.skinCanvas.getContext("2d", { willReadFrequently: true });
  private fullSkinCanvas = document.createElement("canvas");
  private fullSkinCtx: CanvasRenderingContext2D | null = this.fullSkinCanvas.getContext("2d", { willReadFrequently: true });

  private cacheDetectPixels(): void {
    const width = this.detectCanvas.width;
    const height = this.detectCanvas.height;
    if (width < 2 || height < 2 || !this.skinCtx) {
      this.detectPixels = null;
      return;
    }
    const skinW = 160;
    const skinH = Math.max(2, Math.round((height / width) * skinW));
    if (this.skinCanvas.width !== skinW || this.skinCanvas.height !== skinH) {
      this.skinCanvas.width = skinW;
      this.skinCanvas.height = skinH;
    }
    this.skinCtx.drawImage(this.detectCanvas, 0, 0, skinW, skinH);
    this.detectPixels = this.skinCtx.getImageData(0, 0, skinW, skinH).data;
  }

  private cacheFullSkin(video: HTMLVideoElement): void {
    const srcW = video.videoWidth || 1280;
    const srcH = video.videoHeight || 720;
    const skinW = 160;
    const skinH = Math.max(2, Math.round((srcH / srcW) * skinW));
    if (!this.fullSkinCtx) {
      this.fullSkinPixels = null;
      return;
    }
    if (this.fullSkinCanvas.width !== skinW || this.fullSkinCanvas.height !== skinH) {
      this.fullSkinCanvas.width = skinW;
      this.fullSkinCanvas.height = skinH;
    }
    this.fullSkinCtx.drawImage(video, 0, 0, skinW, skinH);
    this.fullSkinPixels = this.fullSkinCtx.getImageData(0, 0, skinW, skinH).data;
    this.fullSkinW = skinW;
    this.fullSkinH = skinH;
  }

  private skinSupport(landmarks: NormalizedLandmark[]): number {
    return this.skinRatio(landmarks, [0, 1, 2, 4, 5, 8, 9, 12, 13, 16, 17, 20]);
  }

  private palmSkin(landmarks: NormalizedLandmark[]): number {
    return this.skinRatio(landmarks, [0, 1, 5, 9, 13, 17]);
  }

  private boxSkin(landmarks: NormalizedLandmark[]): number {
    const width = this.skinCanvas.width;
    const height = this.skinCanvas.height;
    const pixels = this.detectPixels;
    if (!pixels || width < 2 || height < 2) return 1;
    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    for (const point of landmarks) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
    const x0 = Math.max(0, Math.floor(minX * (width - 1)));
    const y0 = Math.max(0, Math.floor(minY * (height - 1)));
    const x1 = Math.min(width - 1, Math.ceil(maxX * (width - 1)));
    const y1 = Math.min(height - 1, Math.ceil(maxY * (height - 1)));
    if (x1 - x0 < 4 || y1 - y0 < 4) return 0;
    let hit = 0;
    let seen = 0;
    const stepX = Math.max(1, Math.floor((x1 - x0) / 7));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 7));
    for (let y = y0; y <= y1; y += stepY) {
      for (let x = x0; x <= x1; x += stepX) {
        const index = (y * width + x) * 4;
        seen += 1;
        if (skinLike(pixels[index], pixels[index + 1], pixels[index + 2])) hit += 1;
      }
    }
    return seen === 0 ? 0 : hit / seen;
  }

  private skinRatio(landmarks: NormalizedLandmark[], ids: number[]): number {
    const width = this.skinCanvas.width;
    const height = this.skinCanvas.height;
    const pixels = this.detectPixels;
    if (!pixels || width < 2 || height < 2) return 1;
    let hit = 0;
    let seen = 0;
    for (const id of ids) {
      const point = landmarks[id];
      if (!point) continue;
      if (point.x < -0.04 || point.y < -0.04 || point.x > 1.04 || point.y > 1.04) continue;
      seen += 1;
      const x = Math.max(0, Math.min(width - 1, Math.round(point.x * (width - 1))));
      const y = Math.max(0, Math.min(height - 1, Math.round(point.y * (height - 1))));
      if (neighborhoodSkin(pixels, width, height, x, y)) hit += 1;
    }
    return seen < 2 ? 1 : hit / seen;
  }

  private faceLike(hand: RawHand, canvasW: number, canvasH: number): boolean {
    const cx = canvasW * 0.5;
    const cy = canvasH * 0.34;
    const rx = canvasW * 0.16;
    const ry = canvasH * 0.2;
    let inFace = 0;
    for (const point of hand.landmarks) {
      const nx = (point.x - cx) / Math.max(1, rx);
      const ny = (point.y - cy) / Math.max(1, ry);
      if (nx * nx + ny * ny < 1.0) inFace += 1;
    }
    const wrist = hand.landmarks[0];
    const palmInFace =
      Math.abs(hand.x - cx) < rx * 1.05 && hand.y > canvasH * 0.16 && hand.y < canvasH * 0.52;
    let chains = 0;
    const boneMin = Math.max(1.6, hand.span * 0.028);
    for (const base of [5, 9, 13, 17]) {
      const mcp = hand.landmarks[base];
      const pip = hand.landmarks[base + 1];
      const dip = hand.landmarks[base + 2];
      const tip = hand.landmarks[base + 3];
      const bones = dist(mcp, pip) > boneMin && dist(pip, dip) > boneMin * 0.8 && dist(dip, tip) > boneMin * 0.8;
      const outward = dist(tip, wrist) > dist(mcp, wrist) * 0.9;
      if (bones && outward) chains += 1;
    }
    let tipsOutside = 0;
    for (const id of [4, 8, 12, 16, 20]) {
      const point = hand.landmarks[id];
      const nx = (point.x - cx) / Math.max(1, rx);
      const ny = (point.y - cy) / Math.max(1, ry);
      if (nx * nx + ny * ny >= 1.15 || point.y > canvasH * 0.56) tipsOutside += 1;
    }
    const realHandInFront = chains >= 2 && tipsOutside >= 2 && hand.span > Math.min(canvasW, canvasH) * 0.09;
    if (realHandInFront) return false;
    const chin =
      Math.abs(hand.x - cx) < canvasW * 0.16 &&
      hand.y > canvasH * 0.42 &&
      hand.y < canvasH * 0.62 &&
      hand.span < Math.min(canvasW, canvasH) * 0.18 &&
      tipsOutside < 2;
    return (inFace >= 10 && palmInFace && wrist.y < canvasH * 0.58) || chin;
  }

  private nearTrackedHand(hand: RawHand): boolean {
    for (const slot of this.slots) {
      if (!slot.present) continue;
      if (Math.hypot(slot.x - hand.x, slot.y - hand.y) < Math.max(70, slot.span * 0.85)) return true;
    }
    return false;
  }

  private slotsNeedRedetect(): boolean {
    if (!this.fullSkinPixels) return false;
    for (const slot of this.slots) {
      if (slot.present && (this.fabricGhost(slot) || (slot.confidence < 0.7 && this.trackSkin(slot) < 0.08))) return true;
    }
    return false;
  }

  private rawNeedsRedetect(raw: RawHand[]): boolean {
    return raw.some((hand) => hand.score < 0.55 && this.rawSkin(hand) < 0.1);
  }

  private dropOffSkin(): void {
    if (!this.fullSkinPixels) return;
    for (const slot of [0, 1] as const) {
      const hand = this.slots[slot];
      if (!hand.present) {
        this.offSkinFor[slot] = 0;
        continue;
      }
      const skin = this.trackSkin(hand);
      const fabric = this.fabricGhost(hand);
      const other = this.slots[slot === 0 ? 1 : 0];
      const paired = other.present && Math.hypot(hand.x - other.x, hand.y - other.y) < Math.max(hand.span, other.span) * 2.4;
      if (!fabric && (skin >= 0.1 || (hand.confidence >= 0.7 && skin >= 0.05) || (paired && skin >= 0.04))) {
        this.offSkinFor[slot] = 0;
        continue;
      }
      this.offSkinFor[slot] += 1;
      if (fabric || (skin < 0.04 && !paired) || this.offSkinFor[slot] >= (paired ? 8 : 4)) {
        this.lastReject += ` drop${slot}:${skin.toFixed(2)}`;
        this.lastSeen[slot] = { x: hand.x, y: hand.y, span: hand.span };
        hand.present = false;
        hand.confidence = 0;
        this.rawHands[slot].present = false;
        this.lostFor[slot] = 1;
        this.offSkinFor[slot] = 0;
        this.recoverNext = true;
      }
    }
  }

  private trackSkin(hand: HandPointer): number {
    return this.landmarkSkin(hand.landmarks, [0, 5, 8, 9, 12, 13, 17, 20]);
  }

  private rawSkin(hand: RawHand): number {
    return this.landmarkSkin(hand.landmarks, [0, 5, 8, 9, 12, 13, 17, 20]);
  }

  private clothGhost(hand: RawHand): boolean {
    return this.fabricGhost(hand) || ((this.clothSupport(hand) >= 0.62 || this.paleSupport(hand) >= 0.72) && this.palmWarmth(hand) < 0.45);
  }

  private sampleCanvas(x: number, y: number): { r: number; g: number; b: number } | null {
    const width = this.fullSkinW;
    const height = this.fullSkinH;
    const pixels = this.fullSkinPixels;
    if (!pixels || width < 2 || height < 2) return null;
    const norm = canvasToDetectNorm(x, y, this.lastVideoW, this.lastVideoH, this.canvasW, this.canvasH);
    if (norm.x < -0.02 || norm.y < -0.02 || norm.x > 1.02 || norm.y > 1.02) return null;
    const sx = Math.max(0, Math.min(width - 1, Math.round(norm.x * (width - 1))));
    const sy = Math.max(0, Math.min(height - 1, Math.round(norm.y * (height - 1))));
    const index = (sy * width + sx) * 4;
    return { r: pixels[index], g: pixels[index + 1], b: pixels[index + 2] };
  }

  private palmWarmth(hand: { landmarks: Landmark[] }): number {
    let hit = 0;
    let seen = 0;
    for (const id of [0, 5, 9, 13, 17]) {
      const point = hand.landmarks[id];
      if (!point) continue;
      const sample = this.sampleCanvas(point.x, point.y);
      if (!sample) continue;
      seen += 1;
      const chroma = Math.max(sample.r, sample.g, sample.b) - Math.min(sample.r, sample.g, sample.b);
      if (skinLike(sample.r, sample.g, sample.b) && chroma >= 34 && sample.r + 2 >= sample.g) hit += 1;
    }
    return seen < 3 ? 0 : hit / seen;
  }

  private fabricGhost(hand: { x: number; y: number; span: number; landmarks: Landmark[] }): boolean {
    if (!this.fullSkinPixels) return false;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let inR = 0;
    let inG = 0;
    let inB = 0;
    let inN = 0;
    let pale = 0;
    for (const point of hand.landmarks) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
      const sample = this.sampleCanvas(point.x, point.y);
      if (!sample) continue;
      inR += sample.r;
      inG += sample.g;
      inB += sample.b;
      inN += 1;
      if (paleCloth(sample.r, sample.g, sample.b) || clothLike(sample.r, sample.g, sample.b)) pale += 1;
    }
    if (inN < 8) return false;
    const warmth = this.palmWarmth(hand);
    const mean = { r: inR / inN, g: inG / inN, b: inB / inN };
    const chroma = Math.max(mean.r, mean.g, mean.b) - Math.min(mean.r, mean.g, mean.b);
    const padX = Math.max(10, (maxX - minX) * 0.22);
    const padY = Math.max(10, (maxY - minY) * 0.22);
    const ring: { x: number; y: number }[] = [];
    const x0 = minX - padX;
    const x1 = maxX + padX;
    const y0 = minY - padY;
    const y1 = maxY + padY;
    for (let i = 0; i < 7; i += 1) {
      const t = i / 6;
      ring.push({ x: x0 + (x1 - x0) * t, y: y0 });
      ring.push({ x: x0 + (x1 - x0) * t, y: y1 });
      ring.push({ x: x0, y: y0 + (y1 - y0) * t });
      ring.push({ x: x1, y: y0 + (y1 - y0) * t });
    }
    let similar = 0;
    let seen = 0;
    let outChroma = 0;
    for (const point of ring) {
      const sample = this.sampleCanvas(point.x, point.y);
      if (!sample) continue;
      seen += 1;
      const distRgb = Math.hypot(sample.r - mean.r, sample.g - mean.g, sample.b - mean.b);
      outChroma += Math.max(sample.r, sample.g, sample.b) - Math.min(sample.r, sample.g, sample.b);
      if (distRgb < 28) similar += 1;
    }
    if (seen < 8) return false;
    const surround = similar / seen;
    const ringChroma = outChroma / seen;
    const paleFrac = pale / inN;
    if (warmth >= 0.6 && surround < 0.72) return false;
    if (surround >= 0.62 && (paleFrac >= 0.4 || chroma < 38) && warmth < 0.55) return true;
    if (surround >= 0.74 && ringChroma < 40 && chroma < 42 && warmth < 0.7) return true;
    return false;
  }

  private paleSupport(hand: RawHand): number {
    const width = this.fullSkinW;
    const height = this.fullSkinH;
    const pixels = this.fullSkinPixels;
    if (!pixels || width < 2 || height < 2) return 0;
    let hit = 0;
    let seen = 0;
    for (const id of [0, 4, 5, 8, 9, 12, 13, 16, 17, 20]) {
      const point = hand.landmarks[id];
      if (!point) continue;
      const norm = canvasToDetectNorm(point.x, point.y, this.lastVideoW, this.lastVideoH, this.canvasW, this.canvasH);
      if (norm.x < -0.04 || norm.y < -0.04 || norm.x > 1.04 || norm.y > 1.04) continue;
      seen += 1;
      const x = Math.max(0, Math.min(width - 1, Math.round(norm.x * (width - 1))));
      const y = Math.max(0, Math.min(height - 1, Math.round(norm.y * (height - 1))));
      const index = (y * width + x) * 4;
      if (paleCloth(pixels[index], pixels[index + 1], pixels[index + 2])) hit += 1;
    }
    return seen < 3 ? 0 : hit / seen;
  }

  private clothSupport(hand: RawHand): number {
    const width = this.fullSkinW;
    const height = this.fullSkinH;
    const pixels = this.fullSkinPixels;
    if (!pixels || width < 2 || height < 2) return 0;
    let hit = 0;
    let seen = 0;
    for (const id of [0, 5, 8, 9, 12, 13, 17, 20]) {
      const point = hand.landmarks[id];
      if (!point) continue;
      const norm = canvasToDetectNorm(point.x, point.y, this.lastVideoW, this.lastVideoH, this.canvasW, this.canvasH);
      if (norm.x < -0.04 || norm.y < -0.04 || norm.x > 1.04 || norm.y > 1.04) continue;
      seen += 1;
      const x = Math.max(0, Math.min(width - 1, Math.round(norm.x * (width - 1))));
      const y = Math.max(0, Math.min(height - 1, Math.round(norm.y * (height - 1))));
      const index = (y * width + x) * 4;
      if (clothLike(pixels[index], pixels[index + 1], pixels[index + 2])) hit += 1;
    }
    return seen < 2 ? 0 : hit / seen;
  }

  private landmarkSkin(landmarks: Landmark[], ids: number[]): number {
    const width = this.fullSkinW;
    const height = this.fullSkinH;
    const pixels = this.fullSkinPixels;
    if (!pixels || width < 2 || height < 2) return 1;
    let hit = 0;
    let seen = 0;
    for (const id of ids) {
      const point = landmarks[id];
      if (!point) continue;
      const norm = canvasToDetectNorm(point.x, point.y, this.lastVideoW, this.lastVideoH, this.canvasW, this.canvasH);
      if (norm.x < -0.04 || norm.y < -0.04 || norm.x > 1.04 || norm.y > 1.04) continue;
      seen += 1;
      const x = Math.max(0, Math.min(width - 1, Math.round(norm.x * (width - 1))));
      const y = Math.max(0, Math.min(height - 1, Math.round(norm.y * (height - 1))));
      if (neighborhoodSkin(pixels, width, height, x, y)) hit += 1;
    }
    return seen < 2 ? 0 : hit / seen;
  }

  private recoverPass = 0;

  private padMap = { x: 0, y: 0, w: 1, h: 1 };
  private cropMap = { x: 0, y: 0, w: 1, h: 1 };

  private detectWidth(bothTracked: boolean): number {
    if (this.detectMode === "video") return bothTracked ? 416 : 480;
    return bothTracked ? 640 : 768;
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
    this.padMap = { x: 0, y: 0, w: 1, h: 1 };
    this.cropMap = { x: 0, y: 0, w: 1, h: 1 };
  }

  private preparePaddedFrame(video: HTMLVideoElement, width: number, padFrac: number): void {
    const srcW = video.videoWidth || 1280;
    const srcH = video.videoHeight || 720;
    const innerH = Math.max(2, Math.round((srcH / srcW) * width));
    const pad = Math.max(8, Math.round(innerH * padFrac));
    const height = innerH + pad * 2;
    if (this.detectCanvas.width !== width || this.detectCanvas.height !== height) {
      this.detectCanvas.width = width;
      this.detectCanvas.height = height;
    }
    this.detectCtx.fillStyle = "#6d6762";
    this.detectCtx.fillRect(0, 0, width, height);
    this.detectCtx.drawImage(video, 0, pad, width, innerH);
    this.padMap = { x: 0, y: -pad / innerH, w: 1, h: height / innerH };
    this.cropMap = { x: 0, y: 0, w: 1, h: 1 };
  }

  private prepareInsetFrame(video: HTMLVideoElement, width: number, insetFrac: number): void {
    const srcW = video.videoWidth || 1280;
    const srcH = video.videoHeight || 720;
    const height = Math.max(2, Math.round((srcH / srcW) * width));
    const insetX = Math.max(8, Math.round(width * insetFrac));
    const insetY = Math.max(8, Math.round(height * insetFrac));
    const dw = width - insetX * 2;
    const dh = height - insetY * 2;
    if (this.detectCanvas.width !== width || this.detectCanvas.height !== height) {
      this.detectCanvas.width = width;
      this.detectCanvas.height = height;
    }
    this.detectCtx.fillStyle = "#6a645f";
    this.detectCtx.fillRect(0, 0, width, height);
    this.detectCtx.drawImage(video, insetX, insetY, dw, dh);
    this.padMap = { x: -insetX / dw, y: -insetY / dh, w: width / dw, h: height / dh };
    this.cropMap = { x: 0, y: 0, w: 1, h: 1 };
  }

  private prepareNeighborCrop(
    video: HTMLVideoElement,
    anchor: { x: number; y: number; span: number },
    canvasW: number,
    canvasH: number,
    width: number,
  ): void {
    const srcW = video.videoWidth || 1280;
    const srcH = video.videoHeight || 720;
    const reach = Math.max(anchor.span * 2.4, Math.min(canvasW, canvasH) * 0.28);
    const towardRight = anchor.x < canvasW * 0.55;
    const cx = towardRight ? anchor.x + reach * 0.72 : anchor.x - reach * 0.72;
    const cy = anchor.y;
    const halfW = reach * 1.15;
    const halfH = reach * 1.25;
    const x0 = Math.max(0, Math.min(canvasW - 8, cx - halfW));
    const y0 = Math.max(0, Math.min(canvasH - 8, cy - halfH));
    const x1 = Math.max(x0 + 8, Math.min(canvasW, cx + halfW));
    const y1 = Math.max(y0 + 8, Math.min(canvasH, cy + halfH));
    const videoX0 = canvasW - x1;
    const videoX1 = canvasW - x0;
    const sx = (videoX0 / canvasW) * srcW;
    const sy = (y0 / canvasH) * srcH;
    const sw = Math.max(8, ((videoX1 - videoX0) / canvasW) * srcW);
    const sh = Math.max(8, ((y1 - y0) / canvasH) * srcH);
    const height = Math.max(2, Math.round((sh / sw) * width));
    if (this.detectCanvas.width !== width || this.detectCanvas.height !== height) {
      this.detectCanvas.width = width;
      this.detectCanvas.height = height;
    }
    this.detectCtx.drawImage(video, sx, sy, sw, sh, 0, 0, width, height);
    this.cropMap = { x: videoX0 / canvasW, y: y0 / canvasH, w: (videoX1 - videoX0) / canvasW, h: (y1 - y0) / canvasH };
    this.padMap = { x: 0, y: 0, w: 1, h: 1 };
  }

  private prepareBottomCrop(video: HTMLVideoElement, width: number): void {
    const srcW = video.videoWidth || 1280;
    const srcH = video.videoHeight || 720;
    const cropH = Math.round(srcH * 0.58);
    const sy = srcH - cropH;
    const height = Math.max(2, Math.round((cropH / srcW) * width));
    if (this.detectCanvas.width !== width || this.detectCanvas.height !== height) {
      this.detectCanvas.width = width;
      this.detectCanvas.height = height;
    }
    this.detectCtx.drawImage(video, 0, sy, srcW, cropH, 0, 0, width, height);
    this.cropMap = { x: 0, y: sy / srcH, w: 1, h: cropH / srcH };
    this.padMap = { x: 0, y: 0, w: 1, h: 1 };
  }

  private prepareSideCrop(video: HTMLVideoElement, side: "left" | "right", width: number): void {
    const srcW = video.videoWidth || 1280;
    const srcH = video.videoHeight || 720;
    const cropW = Math.round(srcW * 0.62);
    const sx = side === "left" ? 0 : srcW - cropW;
    const height = Math.max(2, Math.round((srcH / cropW) * width));
    if (this.detectCanvas.width !== width || this.detectCanvas.height !== height) {
      this.detectCanvas.width = width;
      this.detectCanvas.height = height;
    }
    this.detectCtx.drawImage(video, sx, 0, cropW, srcH, 0, 0, width, height);
    this.cropMap = { x: sx / srcW, y: 0, w: cropW / srcW, h: 1 };
    this.padMap = { x: 0, y: 0, w: 1, h: 1 };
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
        const predicted = current.present
          ? Math.hypot(raw[i].x - (current.x + current.vx * Math.min(dt, 0.12)), raw[i].y - (current.y + current.vy * Math.min(dt, 0.12)))
          : 0;
        let cost = current.present ? Math.min(meanLandmarkDistance(current, raw[i]), predicted) : slot === 0 ? raw[i].x : -raw[i].x;
        if (this.labels[slot] && raw[i].label && this.labels[slot] !== raw[i].label) cost += 70;
        if (raw[i].score < 0.5) cost += 28;
        const skin = this.rawSkin(raw[i]);
        if (skin < 0.12) cost += 36;
        if (this.faceLike(raw[i], this.canvasW, this.canvasH)) cost += 180;
        if (other.present && current.present) {
          const toSelf = Math.hypot(raw[i].x - current.x, raw[i].y - current.y);
          const toOther = Math.hypot(raw[i].x - other.x, raw[i].y - other.y);
          if (toOther + 18 < toSelf) cost += 240;
        }
        if (cost < bestCost) {
          bestCost = cost;
          best = i;
        }
      }
      const speed = Math.hypot(current.vx, current.vy);
      const stale = this.lostFor[slot] > 0.08 || current.confidence < 0.55 || this.trackSkin(current) < 0.12;
      const maxJump = current.present
        ? Math.min(
            current.span * (stale ? 1.2 : 0.95) + 18,
            Math.max(
              current.span * (stale ? 1.05 : 0.72),
              speed * Math.max(dt, 0.06) * 2.4 + 28,
              stale ? 86 : 58,
            ),
          )
        : 1e9;
      if (current.present && best >= 0) {
        const palmJump = Math.hypot(raw[best].x - current.x, raw[best].y - current.y);
        if (palmJump > maxJump || bestCost > maxJump * 1.35) {
          this.lastReject += ` jump${slot}:${Math.round(palmJump)}>${Math.round(maxJump)}`;
          best = -1;
        }
      }
      const seen = this.lastSeen[slot];
      if (!current.present && seen && this.lostFor[slot] < 0.45 && best >= 0) {
        const jump = Math.hypot(raw[best].x - seen.x, raw[best].y - seen.y);
        const limit = Math.max(96, seen.span * 1.45);
        if (jump > limit && raw[best].score < 0.92) {
          this.lastReject += ` reacq${slot}:${Math.round(jump)}`;
          best = -1;
        }
      }
      if (!current.present && other.present && best >= 0) {
        const pairGap = Math.hypot(raw[best].x - other.x, raw[best].y - other.y);
        if (pairGap > Math.max(other.span, raw[best].span) * 4.4) {
          this.lastReject += ` pair${slot}:${Math.round(pairGap)}`;
          best = -1;
        }
      }
      if (current.present && best >= 0) {
        const next = raw[best];
        const jumpedUp = next.y < current.y - Math.max(70, current.span * 0.9);
        const intoFace = next.y < current.y && this.faceLike(next, this.canvasW, this.canvasH);
        if (jumpedUp && intoFace) {
          this.lastReject += ` facejump${slot}`;
          best = -1;
        }
      }
      if (best >= 0) {
        used.add(best);
        this.follow(slot, raw[best], dt);
        this.lostFor[slot] = 0;
        this.lastSeen[slot] = { x: raw[best].x, y: raw[best].y, span: raw[best].span };
        if (raw[best].label) this.labels[slot] = raw[best].label;
      } else {
        this.lostFor[slot] += dt;
        this.predictSlot(slot, dt);
      }
    }
    this.preventSwap();
    this.rejectCollapsedPair();
    this.rejectSameRegionPair();
    this.rememberPair();
    if (this.slots[0].present && this.slots[1].present) this.hadPair = true;
  }

  private rememberPair(): void {
    const left = this.slots[0];
    const right = this.slots[1];
    if (!left.present || !right.present) return;
    for (const slot of [0, 1] as const) {
      const hand = this.slots[slot];
      const other = this.slots[slot === 0 ? 1 : 0];
      this.pairRel[slot] = {
        x: hand.x - other.x,
        y: hand.y - other.y,
        landmarks: hand.landmarks.map((point) => ({ x: point.x - other.x, y: point.y - other.y })),
      };
    }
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
      this.rawVel[slot] = { x: 0, y: 0 };
      this.prevRaw[slot] = { x: raw.x, y: raw.y };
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
      hand.vx = hand.vx * 0.38 + (hand.x - prevX) * inv * 0.62;
      hand.vy = hand.vy * 0.38 + (hand.y - prevY) * inv * 0.62;
      const prev = this.prevRaw[slot];
      if (prev) {
        const rvx = (raw.x - prev.x) * inv;
        const rvy = (raw.y - prev.y) * inv;
        this.rawVel[slot] = {
          x: this.rawVel[slot].x * 0.35 + rvx * 0.65,
          y: this.rawVel[slot].y * 0.35 + rvy * 0.65,
        };
      }
      this.prevRaw[slot] = { x: raw.x, y: raw.y };
    }
    hand.rawX = raw.x;
    hand.rawY = raw.y;
    hand.confidence = raw.score;
    hand.present = true;
  }

  private lockOrPredict(_dt: number): void {
    const age = this.detectCaptureAt > 0 ? (performance.now() - this.detectCaptureAt) / 1000 : 0;
    const lead = age > 0.22 ? 0 : Math.min(0.11, Math.max(0, age * 0.8));
    for (const slot of [0, 1]) {
      const hand = this.slots[slot];
      if (!hand.present) continue;
      if (this.lostFor[slot] > 0) {
        hand.vx *= 0.86;
        hand.vy *= 0.86;
        continue;
      }
      const filter = this.filters[slot];
      const speed = Math.hypot(this.rawVel[slot].x, this.rawVel[slot].y);
      const leadGain = speed > 80 ? 1 : 0.45;
      const dx = clampLead(this.rawVel[slot].x * lead * leadGain, 28);
      const dy = clampLead(this.rawVel[slot].y * lead * leadGain, 28);
      hand.x = filter.x.value + dx;
      hand.y = filter.y.value + dy;
      hand.tipX = filter.tipX.value + dx;
      hand.tipY = filter.tipY.value + dy;
      for (let i = 0; i < 21; i += 1) {
        hand.landmarks[i].x = filter.landmarks[i].x.value + dx;
        hand.landmarks[i].y = filter.landmarks[i].y.value + dy;
      }
    }
  }

  private predictSlot(slot: number, dt: number): void {
    const hand = this.slots[slot];
    if (!hand.present) return;
    const other = this.slots[slot === 0 ? 1 : 0];
    const hold = other.present || this.hadPair ? 0.42 : 0.16;
    if (this.lostFor[slot] > hold) {
      this.lastSeen[slot] = { x: hand.x, y: hand.y, span: hand.span };
      hand.present = false;
      hand.confidence = 0;
      this.rawHands[slot].present = false;
      return;
    }
    const rel = this.pairRel[slot];
    if (other.present && rel) {
      const prevX = hand.x;
      const prevY = hand.y;
      hand.x = other.x + rel.x;
      hand.y = other.y + rel.y;
      hand.tipX += hand.x - prevX;
      hand.tipY += hand.y - prevY;
      for (let i = 0; i < 21; i += 1) {
        const offset = rel.landmarks[i];
        if (!offset) continue;
        hand.landmarks[i].x = other.x + offset.x;
        hand.landmarks[i].y = other.y + offset.y;
      }
      hand.vx = other.vx;
      hand.vy = other.vy;
      hand.present = true;
      hand.confidence = Math.min(hand.confidence, 0.28);
      return;
    }
    if (this.lostFor[slot] < 0.1) {
      const step = Math.min(dt, 0.02);
      hand.x += hand.vx * step;
      hand.y += hand.vy * step;
      hand.tipX += hand.vx * step;
      hand.tipY += hand.vy * step;
      for (const point of hand.landmarks) {
        point.x += hand.vx * step;
        point.y += hand.vy * step;
      }
    }
    hand.vx *= 0.78;
    hand.vy *= 0.78;
    hand.confidence = Math.min(hand.confidence, 0.28);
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
    const swapSeen = this.lastSeen[0];
    this.lastSeen[0] = this.lastSeen[1];
    this.lastSeen[1] = swapSeen;
    const swapRel = this.pairRel[0];
    this.pairRel[0] = this.pairRel[1];
    this.pairRel[1] = swapRel;
  }

  private dropOffscreen(canvasW: number, canvasH: number): void {
    for (const slot of [0, 1]) {
      const hand = this.slots[slot];
      if (!hand.present) continue;
      const marginX = Math.max(64, hand.span * 0.9);
      const marginY = Math.max(56, hand.span * 0.9);
      if (hand.x < -marginX || hand.x > canvasW + marginX || hand.y < -marginY || hand.y > canvasH + marginY) {
        this.lastSeen[slot] = { x: hand.x, y: hand.y, span: hand.span };
        hand.present = false;
        hand.confidence = 0;
        this.rawHands[slot].present = false;
        this.lostFor[slot] = 1;
      }
    }
  }

  private rejectSameRegionPair(): void {
    const left = this.slots[0];
    const right = this.slots[1];
    if (!left.present || !right.present) return;
    const mean = meanLandmarkDistance(left, right);
    const wristGap = dist(left.landmarks[0], right.landmarks[0]);
    const palmGap = Math.hypot(left.x - right.x, left.y - right.y);
    const span = Math.max(left.span, right.span);
    const iou = boxIou(left.landmarks, right.landmarks);
    const sameRegion = iou > 0.86 && mean < span * 0.46 && wristGap < span * 0.42 && palmGap < span * 0.5;
    if (!sameRegion) return;
    this.lastReject += ` region`;
    const drop = left.confidence <= right.confidence ? 0 : 1;
    this.lastSeen[drop] = { x: this.slots[drop].x, y: this.slots[drop].y, span: this.slots[drop].span };
    this.slots[drop].present = false;
    this.slots[drop].confidence = 0;
    this.rawHands[drop].present = false;
    this.lostFor[drop] = 1;
  }

  private rejectCollapsedPair(): void {
    const left = this.slots[0];
    const right = this.slots[1];
    if (!left.present || !right.present) return;
    const mean = meanLandmarkDistance(left, right);
    const wristGap = dist(left.landmarks[0], right.landmarks[0]);
    const palmGap = Math.hypot(left.x - right.x, left.y - right.y);
    const span = Math.max(left.span, right.span);
    const sameHand =
      (mean < 18 && wristGap < 28 && palmGap < 26) ||
      (boxIou(left.landmarks, right.landmarks) > 0.78 && wristGap < 34 && palmGap < 30 && mean < span * 0.28);
    if (!sameHand) return;
    this.lastReject += ` collapse`;
    const drop = left.confidence <= right.confidence ? 0 : 1;
    this.lastSeen[drop] = { x: this.slots[drop].x, y: this.slots[drop].y, span: this.slots[drop].span };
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

function remapLandmarks(
  landmarks: NormalizedLandmark[],
  region: { x: number; y: number; w: number; h: number },
): NormalizedLandmark[] {
  if (region.x === 0 && region.y === 0 && region.w === 1 && region.h === 1) return landmarks;
  return landmarks.map((point) => ({
    ...point,
    x: region.x + point.x * region.w,
    y: region.y + point.y * region.h,
  }));
}

function mergeHands(hands: RawHand[]): RawHand[] {
  const unique: RawHand[] = [];
  const ranked = [...hands].sort((a, b) => b.score - a.score);
  for (const hand of ranked) {
    if (!unique.some((kept) => handsOverlap(kept, hand))) unique.push(hand);
    if (unique.length >= 2) break;
  }
  return unique;
}

function compactHand(hand: RawHand): boolean {
  let near = 0;
  const limit = hand.span * 2.7;
  for (const point of hand.landmarks) {
    if (Math.hypot(point.x - hand.x, point.y - hand.y) <= limit) near += 1;
  }
  return near >= 14;
}

function handsOverlap(
  a: { x: number; y: number; landmarks: Landmark[] },
  b: { x: number; y: number; landmarks: Landmark[] },
): boolean {
  const mean = meanLandmarkDistance(a, b);
  const wristGap = dist(a.landmarks[0], b.landmarks[0]);
  const palmGap = Math.hypot(a.x - b.x, a.y - b.y);
  if (mean < 12 || (wristGap < 14 && mean < 16)) return true;
  return boxIou(a.landmarks, b.landmarks) > 0.94 && wristGap < 16 && palmGap < 18;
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

function canvasToDetectNorm(
  x: number,
  y: number,
  videoW: number,
  videoH: number,
  canvasW: number,
  canvasH: number,
): { x: number; y: number } {
  const videoAspect = videoW / Math.max(1, videoH);
  const canvasAspect = canvasW / Math.max(1, canvasH);
  let drawW = canvasW;
  let drawH = canvasH;
  let offsetX = 0;
  let offsetY = 0;
  if (canvasAspect > videoAspect) {
    drawH = canvasW / videoAspect;
    offsetY = (canvasH - drawH) / 2;
  } else {
    drawW = canvasH * videoAspect;
    offsetX = (canvasW - drawW) / 2;
  }
  const nx = (x - offsetX) / Math.max(1, drawW);
  const ny = (y - offsetY) / Math.max(1, drawH);
  return { x: 1 - nx, y: ny };
}

function clampLead(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, value));
}

function neighborhoodSkin(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
): boolean {
  let hit = 0;
  let seen = 0;
  for (let oy = -1; oy <= 1; oy += 1) {
    for (let ox = -1; ox <= 1; ox += 1) {
      const sx = Math.max(0, Math.min(width - 1, x + ox));
      const sy = Math.max(0, Math.min(height - 1, y + oy));
      const index = (sy * width + sx) * 4;
      seen += 1;
      if (skinLike(pixels[index], pixels[index + 1], pixels[index + 2])) hit += 1;
    }
  }
  return hit >= Math.ceil(seen * 0.45);
}

function clothLike(r: number, g: number, b: number): boolean {
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  return chroma < 42 && r - g < 18 && r > 118 && b > 96 && g > 100;
}

function paleCloth(r: number, g: number, b: number): boolean {
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  return r > 150 && g > 140 && b > 120 && chroma < 52 && r - g < 24 && g + 4 >= b;
}

function skinLike(r: number, g: number, b: number): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  if (y < 24 || y > 246) return false;
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  if (chroma < 8) return false;
  if (g > r + 10 && g > b + 4) return false;
  if (b > r + 8 && b > g) return false;
  if (r + 6 < g || r + 2 < b) return false;
  if (r - b < 4 && y > 150) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  const warm = r >= g - 6 && r >= b && r - b >= 6;
  const ycbcr = cr >= 128 && cr <= 190 && cb >= 70 && cb <= 140;
  return warm || ycbcr;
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
    minHandDetectionConfidence: 0.32,
    minHandPresenceConfidence: 0.28,
    minTrackingConfidence: 0.28,
  });
}

function measureDetectMs(landmarker: HandLandmarker, stampBase: number): number {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 180;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#6d6762";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  landmarker.detectForVideo(canvas, stampBase);
  const started = performance.now();
  landmarker.detectForVideo(canvas, stampBase + 33);
  landmarker.detectForVideo(canvas, stampBase + 66);
  return (performance.now() - started) / 2;
}

async function pickLandmarker(): Promise<HandLandmarker> {
  const cpu = await createLandmarker("CPU").catch(() => null);
  const gpu = await createLandmarker("GPU").catch(() => null);
  if (cpu && gpu) {
    const cpuMs = measureDetectMs(cpu, 10);
    const gpuMs = measureDetectMs(gpu, 200);
    if (gpuMs + 6 < cpuMs) {
      cpu.close();
      return gpu;
    }
    gpu.close();
    return cpu;
  }
  if (cpu) return cpu;
  if (gpu) return gpu;
  return await createLandmarker("CPU");
}
