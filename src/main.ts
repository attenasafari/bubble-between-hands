import "./style.css";
import { BubbleAudio } from "./audio.ts";
import { DemoHands } from "./demo.ts";
import { FilmWorld, hintFor } from "./film.ts";
import { HandTracker } from "./hands.ts";
import { drawIdlePreview, FilmRenderer } from "./render.ts";
import type { PlayMode, Settings } from "./types.ts";

const nativeError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  const text = args.map((arg) => String(arg)).join(" ");
  if (text.includes("Created TensorFlow Lite XNNPACK delegate")) return;
  nativeError(...args);
};

const canvas = document.querySelector<HTMLCanvasElement>("#stage")!;
const video = document.querySelector<HTMLVideoElement>("#webcam")!;
const startEl = document.querySelector<HTMLElement>("#start")!;
const hudEl = document.querySelector<HTMLElement>("#hud")!;
const hintEl = document.querySelector<HTMLElement>("#hint")!;
const statusEl = document.querySelector<HTMLElement>("#start-status")!;
const playStatusEl = document.querySelector<HTMLElement>("#play-status")!;
const settingsPanel = document.querySelector<HTMLElement>("#settings-panel")!;
const startWebcamBtn = document.querySelector<HTMLButtonElement>("#start-webcam")!;
const startDemoBtn = document.querySelector<HTMLButtonElement>("#start-demo")!;
const soundBtn = document.querySelector<HTMLButtonElement>("#sound-toggle")!;
const modeBtn = document.querySelector<HTMLButtonElement>("#mode-toggle")!;
const settingsBtn = document.querySelector<HTMLButtonElement>("#settings-toggle")!;
const settingsCloseBtn = document.querySelector<HTMLButtonElement>("#settings-close")!;
const popInput = document.querySelector<HTMLInputElement>("#set-pop")!;
const irisInput = document.querySelector<HTMLInputElement>("#set-iris")!;
const wobbleInput = document.querySelector<HTMLInputElement>("#set-wobble")!;
const dimInput = document.querySelector<HTMLInputElement>("#set-dim")!;
const cameraIcon = modeBtn.querySelector<SVGElement>(".icon-camera")!;
const pointerIcon = modeBtn.querySelector<SVGElement>(".icon-pointer")!;

const renderer = new FilmRenderer(canvas);
const audio = new BubbleAudio();
const tracker = new HandTracker();
const demo = new DemoHands();
const world = new FilmWorld();
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const settings: Settings = {
  popStretch: Number(popInput.value),
  iridescence: Number(irisInput.value),
  wobble: Number(wobbleInput.value),
  dim: Number(dimInput.value),
};

let mode: PlayMode = "idle";
let width = 0;
let height = 0;
let lastTs = performance.now();
let hintText = "";
const query = new URLSearchParams(location.search);
const telemetryOn = query.has("telemetry");
const debugOn = query.has("debug");
const telemetryFrames: Record<string, number>[] = [];
if (telemetryOn) {
  (window as unknown as { __bubbleTelemetry: { frames: Record<string, number>[] } }).__bubbleTelemetry = {
    frames: telemetryFrames,
  };
  (window as unknown as { __handDebug: () => string }).__handDebug = () => tracker.lastReject;
  (window as unknown as { __handRaw: () => unknown }).__handRaw = () => ({
    region: tracker.lastRegion,
    found: tracker.lastFound,
    log: tracker.detectLog.slice(-8),
    raw: tracker.hands.map((hand, index) => ({
      present: hand.present,
      x: tracker.rawHands[index].x,
      y: tracker.rawHands[index].y,
      rawX: hand.rawX,
      rawY: hand.rawY,
    })),
  });
  (window as unknown as { __handPose: () => unknown }).__handPose = () =>
    tracker.hands.map((hand) => ({
      present: hand.present,
      x: hand.x,
      y: hand.y,
      landmarks: hand.landmarks.map((point) => ({ x: point.x, y: point.y })),
    }));
}

function resize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
  width = window.innerWidth;
  height = window.innerHeight;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  renderer.resize(width, height, dpr);
}

function setHint(text: string): void {
  if (text === hintText) return;
  hintText = text;
  hintEl.textContent = text;
}

function showPlayUi(): void {
  startEl.hidden = true;
  hudEl.hidden = false;
  hintEl.hidden = false;
}

function cameraErrorMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Camera permission was denied. You can try with the mouse.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No camera was found. You can try with the mouse.";
  }
  return "The camera could not start. You can try with the mouse.";
}

function showPlayStatus(text: string): void {
  playStatusEl.hidden = false;
  playStatusEl.textContent = text;
  window.setTimeout(() => {
    if (playStatusEl.textContent === text) playStatusEl.hidden = true;
  }, 4200);
}

function syncModeButton(): void {
  const webcam = mode === "webcam";
  cameraIcon.toggleAttribute("hidden", webcam);
  pointerIcon.toggleAttribute("hidden", !webcam);
  modeBtn.setAttribute("aria-label", webcam ? "Switch to mouse" : "Switch to webcam");
}

async function beginWebcam(): Promise<void> {
  startWebcamBtn.disabled = true;
  startDemoBtn.disabled = true;
  statusEl.textContent = "Starting the camera and hand tracking…";
  try {
    await audio.unlock();
    await tracker.start(video);
    mode = "webcam";
    world.reset();
    showPlayUi();
    syncModeButton();
    statusEl.textContent = "";
  } catch (error) {
    const message = cameraErrorMessage(error);
    if (mode === "idle") statusEl.textContent = message;
    else showPlayStatus(message);
  } finally {
    startWebcamBtn.disabled = false;
    startDemoBtn.disabled = false;
  }
}

async function beginDemo(): Promise<void> {
  await audio.unlock();
  tracker.stop(video);
  mode = "demo";
  world.reset();
  demo.reset(width, height);
  showPlayUi();
  syncModeButton();
  statusEl.textContent = "";
  playStatusEl.hidden = true;
}

function canvasPoint(event: PointerEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function bindUi(): void {
  startWebcamBtn.addEventListener("click", () => {
    void beginWebcam();
  });
  startDemoBtn.addEventListener("click", () => {
    void beginDemo();
  });
  soundBtn.addEventListener("click", () => {
    const next = !audio.isMuted;
    audio.setMuted(next);
    soundBtn.setAttribute("aria-pressed", next ? "false" : "true");
    soundBtn.setAttribute("aria-label", next ? "Unmute sound" : "Mute sound");
  });
  modeBtn.addEventListener("click", () => {
    if (mode === "webcam") {
      void beginDemo();
    } else {
      void beginWebcam();
    }
  });
  settingsBtn.addEventListener("click", () => {
    const open = settingsPanel.hidden;
    settingsPanel.hidden = !open;
    settingsBtn.setAttribute("aria-expanded", open ? "true" : "false");
  });
  settingsCloseBtn.addEventListener("click", () => {
    settingsPanel.hidden = true;
    settingsBtn.setAttribute("aria-expanded", "false");
  });
  const syncSettings = (): void => {
    settings.popStretch = Number(popInput.value);
    settings.iridescence = Number(irisInput.value);
    settings.wobble = Number(wobbleInput.value);
    settings.dim = Number(dimInput.value);
  };
  for (const input of [popInput, irisInput, wobbleInput, dimInput]) {
    input.addEventListener("input", syncSettings);
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (mode !== "demo") return;
    canvas.setPointerCapture(event.pointerId);
    const point = canvasPoint(event);
    demo.pointerDown(event.pointerId, point.x, point.y);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (mode !== "demo") return;
    const point = canvasPoint(event);
    demo.pointerMove(event.pointerId, point.x, point.y);
  });
  const endPointer = (event: PointerEvent): void => {
    if (mode !== "demo") return;
    demo.pointerUp(event.pointerId);
  };
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener(
    "wheel",
    (event) => {
      if (mode !== "demo") return;
      event.preventDefault();
      demo.wheel(event.deltaY);
    },
    { passive: false },
  );
}

function frame(ts: number): void {
  const dt = Math.min(0.12, Math.max(0.001, (ts - lastTs) / 1000));
  lastTs = ts;
  const time = ts / 1000;

  if (mode === "idle") {
    drawIdlePreview(renderer, width, height, time);
  } else {
    if (mode === "webcam") tracker.update(video, width, height, dt);
    if (mode === "demo") demo.update(width, height, dt);
    const hands = mode === "webcam" ? tracker.hands : demo.hands;
    world.update(hands, settings, dt, width, height, reducedMotion);
    if (world.lastEvent === "spawn") audio.bloop();
    if (world.lastEvent === "pop") audio.pop(world.popEnergy);
    audio.setHold(world.phase === "held", world.stretch, world.tension);
    renderer.draw({
      width,
      height,
      video,
      webcam: mode === "webcam",
      dim: settings.dim,
      hands,
      world,
      settings,
      time,
      debug: debugOn,
    });
    setHint(hintFor(mode, hands, world));
    if (telemetryOn) {
      const film = world.films[0];
      telemetryFrames.push({
        t: time,
        dt,
        fps: 1 / Math.max((ts - (telemetryFrames.at(-1)?.tMs ?? ts - dt * 1000)) / 1000, 0.001),
        tMs: ts,
        rawLx: hands[0].rawX,
        rawLy: hands[0].rawY,
        rawRx: hands[1].rawX,
        rawRy: hands[1].rawY,
        lx: hands[0].x,
        ly: hands[0].y,
        rx: hands[1].x,
        ry: hands[1].y,
        lp: hands[0].present ? 1 : 0,
        rp: hands[1].present ? 1 : 0,
        cx: film?.cx ?? 0,
        cy: film?.cy ?? 0,
        midX: hands[0].present && hands[1].present ? (hands[0].x + hands[1].x) * 0.5 : 0,
        midY: hands[0].present && hands[1].present ? (hands[0].y + hands[1].y) * 0.5 : 0,
        centerOff:
          film?.alive && hands[0].present && hands[1].present
            ? Math.hypot(film.cx - (hands[0].x + hands[1].x) * 0.5, film.cy - (hands[0].y + hands[1].y) * 0.5)
            : 0,
        gap: hands[0].present && hands[1].present ? Math.hypot(hands[0].x - hands[1].x, hands[0].y - hands[1].y) : 0,
        radius: film?.radius ?? 0,
        sizeDelta:
          film?.alive && telemetryFrames.at(-1)?.alive === 1
            ? Math.abs((film.radius ?? 0) - (telemetryFrames.at(-1)?.radius ?? film.radius ?? 0))
            : 0,
        hole: film?.hole ?? 0,
        fade: film?.fade ?? 0,
        lc: hands[0].confidence,
        rc: hands[1].confidence,
        leftAx: film?.leftAnchorX ?? 0,
        leftAy: film?.leftAnchorY ?? 0,
        rightAx: film?.rightAnchorX ?? 0,
        rightAy: film?.rightAnchorY ?? 0,
        detectLag: Math.hypot((hands[0].x ?? 0) - (hands[0].rawX ?? 0), (hands[0].y ?? 0) - (hands[0].rawY ?? 0)),
        detectMs: tracker.lastDetectMs,
        rawN: tracker.lastRawCount,
        detectVideo: tracker.detectMode === "video" ? 1 : 0,
        frozen: film?.alive && (hands[0].confidence < 0.22 || hands[1].confidence < 0.22 || !(hands[0].present && hands[1].present)) ? 1 : 0,
        strain: film?.strain ?? 0,
        tension: film?.tension ?? 0,
        alive: film?.alive ? 1 : 0,
        particles: world.particles.length,
      });
      if (telemetryFrames.length > 4000) telemetryFrames.shift();
    }
  }

  requestAnimationFrame(frame);
}

resize();
bindUi();
window.addEventListener("resize", resize);
requestAnimationFrame(frame);
