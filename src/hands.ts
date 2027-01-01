import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from "@mediapipe/tasks-vision";
import { coverMap, dist, expSmooth } from "./math.ts";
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
};

function mapLandmarks(
  landmarks: NormalizedLandmark[],
  videoW: number,
  videoH: number,
  canvasW: number,
  canvasH: number,
): Landmark[] {
  return landmarks.map((point) => coverMap(1 - point.x, point.y, videoW, videoH, canvasW, canvasH));
}

function rawFromLandmarks(landmarks: Landmark[]): RawHand {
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
  };
}

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private lastVideoTime = -1;
  private slots: [HandPointer, HandPointer] = [emptyHand(), emptyHand()];
  private lostFor: [number, number] = [0, 0];

  get hands(): [HandPointer, HandPointer] {
    return this.slots;
  }

  async start(video: HTMLVideoElement): Promise<void> {
    if (!this.landmarker) {
      this.landmarker = await createLandmarker();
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
    this.slots = [emptyHand(), emptyHand()];
    this.lostFor = [0, 0];
  }

  stop(video: HTMLVideoElement): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    video.srcObject = null;
    this.slots = [emptyHand(), emptyHand()];
  }

  update(video: HTMLVideoElement, canvasW: number, canvasH: number, dt: number): void {
    if (!this.landmarker || video.readyState < 2) {
      this.decayMissing(dt);
      return;
    }
    if (video.currentTime === this.lastVideoTime) {
      this.integrate(dt);
      return;
    }
    this.lastVideoTime = video.currentTime;
    const result = this.landmarker.detectForVideo(video, performance.now());
    const raw: RawHand[] = [];
    const videoW = video.videoWidth || 1280;
    const videoH = video.videoHeight || 720;
    for (const landmarks of result.landmarks) {
      raw.push(rawFromLandmarks(mapLandmarks(landmarks, videoW, videoH, canvasW, canvasH)));
    }
    this.assign(raw, dt);
  }

  private assign(raw: RawHand[], dt: number): void {
    const used = new Set<number>();
    for (let slot = 0; slot < 2; slot += 1) {
      const current = this.slots[slot];
      let best = -1;
      let bestDist = current.present ? 180 : 1e9;
      for (let i = 0; i < raw.length; i += 1) {
        if (used.has(i)) continue;
        const d = current.present ? dist(current, raw[i]) : raw[i].x;
        if (!current.present) {
          if (best === -1 || raw[i].x < raw[best].x) best = i;
          continue;
        }
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
      if (!current.present && raw.length > 0) {
        best = -1;
        let bestX = slot === 0 ? 1e9 : -1e9;
        for (let i = 0; i < raw.length; i += 1) {
          if (used.has(i)) continue;
          if (slot === 0 ? raw[i].x < bestX : raw[i].x > bestX) {
            bestX = raw[i].x;
            best = i;
          }
        }
      }
      if (best >= 0) {
        used.add(best);
        this.follow(slot, raw[best], dt);
        this.lostFor[slot] = 0;
      } else {
        this.lostFor[slot] += dt;
        if (this.lostFor[slot] > 0.16) {
          current.present = false;
          current.vx *= 0.8;
          current.vy *= 0.8;
        }
      }
    }
  }

  private follow(slot: number, raw: RawHand, dt: number): void {
    const hand = this.slots[slot];
    const prevX = hand.x;
    const prevY = hand.y;
    if (!hand.present) {
      hand.x = raw.x;
      hand.y = raw.y;
      hand.tipX = raw.tipX;
      hand.tipY = raw.tipY;
      hand.vx = 0;
      hand.vy = 0;
      hand.openness = raw.openness;
      hand.landmarks = raw.landmarks.map((point) => ({ x: point.x, y: point.y }));
    } else {
      hand.x = expSmooth(hand.x, raw.x, dt, 0.055);
      hand.y = expSmooth(hand.y, raw.y, dt, 0.055);
      hand.tipX = expSmooth(hand.tipX, raw.tipX, dt, 0.05);
      hand.tipY = expSmooth(hand.tipY, raw.tipY, dt, 0.05);
      hand.openness = expSmooth(hand.openness, raw.openness, dt, 0.09);
      for (let i = 0; i < 21; i += 1) {
        hand.landmarks[i].x = expSmooth(hand.landmarks[i].x, raw.landmarks[i].x, dt, 0.05);
        hand.landmarks[i].y = expSmooth(hand.landmarks[i].y, raw.landmarks[i].y, dt, 0.05);
      }
      const inv = 1 / Math.max(dt, 0.001);
      hand.vx = expSmooth(hand.vx, (hand.x - prevX) * inv, dt, 0.04);
      hand.vy = expSmooth(hand.vy, (hand.y - prevY) * inv, dt, 0.04);
    }
    hand.span = expSmooth(hand.span, raw.span, dt, 0.08);
    hand.present = true;
  }

  private integrate(dt: number): void {
    for (const hand of this.slots) {
      if (!hand.present) continue;
      hand.x += hand.vx * dt * 0.15;
      hand.y += hand.vy * dt * 0.15;
    }
  }

  private decayMissing(dt: number): void {
    for (let i = 0; i < 2; i += 1) {
      this.lostFor[i] += dt;
      if (this.lostFor[i] > 0.16) this.slots[i].present = false;
    }
  }
}

function publicAsset(path: string): string {
  const base = import.meta.env.BASE_URL || "./";
  return new URL(path, new URL(base, document.baseURI)).href;
}

async function createLandmarker(): Promise<HandLandmarker> {
  const vision = await FilesetResolver.forVisionTasks(publicAsset("mediapipe/wasm"));
  const base = {
    modelAssetPath: publicAsset("models/hand_landmarker.task"),
  };
  try {
    return await HandLandmarker.createFromOptions(vision, {
      baseOptions: { ...base, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands: 2,
    });
  } catch {
    return await HandLandmarker.createFromOptions(vision, {
      baseOptions: { ...base, delegate: "CPU" },
      runningMode: "VIDEO",
      numHands: 2,
    });
  }
}
