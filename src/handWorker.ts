import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from "@mediapipe/tasks-vision";

type WorkerScope = typeof self & {
  import?: (url: string) => Promise<{ default?: unknown }>;
  ModuleFactory?: unknown;
};

const nativeError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  const text = args.map((arg) => String(arg)).join(" ");
  if (text.includes("Created TensorFlow Lite XNNPACK delegate")) return;
  nativeError(...args);
};

const workerScope = self as WorkerScope;
if (typeof workerScope.import === "undefined") {
  workerScope.import = async (url: string) => {
    const loaded = await import(/* @vite-ignore */ url);
    if (loaded?.default) workerScope.ModuleFactory = loaded.default;
    return loaded;
  };
}

type DetectedHand = {
  landmarks: NormalizedLandmark[];
  score: number;
  label: string;
};

type InitMessage = {
  type: "init";
  wasm: string;
  model: string;
  mode?: "image" | "video";
};

type DetectMessage = {
  type: "detect";
  id: number;
  stamp: number;
  bitmap: ImageBitmap;
  image?: boolean;
};

type WorkerRequest = InitMessage | DetectMessage;

let landmarker: HandLandmarker | null = null;
let imageLandmarker: HandLandmarker | null = null;
let preferVideo = false;
let activeDelegate = "unknown";

async function createLandmarker(wasm: string, model: string, delegate: "GPU" | "CPU"): Promise<HandLandmarker> {
  const vision = await FilesetResolver.forVisionTasks(wasm, true);
  return await HandLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: model,
      delegate,
    },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.32,
    minHandPresenceConfidence: 0.28,
    minTrackingConfidence: 0.28,
  });
}

async function createImageLandmarker(wasm: string, model: string): Promise<HandLandmarker> {
  const vision = await FilesetResolver.forVisionTasks(wasm, true);
  return await HandLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: model,
      delegate: "CPU",
    },
    runningMode: "IMAGE",
    numHands: 2,
    minHandDetectionConfidence: 0.28,
    minHandPresenceConfidence: 0.24,
  });
}

async function pickLandmarker(wasm: string, model: string): Promise<HandLandmarker> {
  if (preferVideo) {
    const gpu = await createLandmarker(wasm, model, "GPU").catch(() => null);
    if (gpu) {
      activeDelegate = "GPU";
      return gpu;
    }
    const cpu = await createLandmarker(wasm, model, "CPU").catch(() => null);
    if (cpu) {
      activeDelegate = "CPU";
      return cpu;
    }
  }
  const cpu = await createLandmarker(wasm, model, "CPU").catch(() => null);
  if (cpu) {
    activeDelegate = "CPU";
    return cpu;
  }
  activeDelegate = "GPU";
  return await createLandmarker(wasm, model, "GPU");
}

function serialize(result: ReturnType<HandLandmarker["detectForVideo"]>): DetectedHand[] {
  return result.landmarks.map((landmarks, index) => {
    const category = result.handedness[index]?.[0];
    return {
      landmarks,
      score: category?.score ?? 0.7,
      label: category?.categoryName ?? "",
    };
  });
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  if (message.type === "init") {
    preferVideo = message.mode === "video";
    void pickLandmarker(message.wasm, message.model)
      .then(async (instance) => {
        landmarker = instance;
        imageLandmarker = preferVideo ? null : await createImageLandmarker(message.wasm, message.model).catch(() => null);
        self.postMessage({
          type: "ready",
          delegate: activeDelegate,
          mode: preferVideo ? "video" : "image",
        });
      })
      .catch((error: unknown) => {
        self.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) });
      });
    return;
  }
  if (message.type !== "detect" || !landmarker) {
    message.bitmap?.close();
    self.postMessage({
      type: "error",
      id: message.type === "detect" ? message.id : undefined,
      message: "Hand landmarker is not ready",
    });
    return;
  }
  const started = performance.now();
  try {
    const result =
      preferVideo || !imageLandmarker
        ? landmarker.detectForVideo(message.bitmap, message.stamp)
        : imageLandmarker.detect(message.bitmap);
    self.postMessage({
      type: "result",
      id: message.id,
      detectMs: performance.now() - started,
      hands: serialize(result),
    });
  } catch (error) {
    self.postMessage({
      type: "error",
      id: message.id,
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    message.bitmap.close();
  }
};
