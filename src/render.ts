import type { BubbleWorld } from "./bubble.ts";
import type { HandPointer, Settings } from "./types.ts";

export type Scene = {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  video: HTMLVideoElement | null;
  webcam: boolean;
  dim: number;
  hands: [HandPointer, HandPointer];
  world: BubbleWorld;
  settings: Settings;
  time: number;
};

export function drawScene(scene: Scene): void {
  const { ctx, width, height } = scene;
  ctx.clearRect(0, 0, width, height);
  drawBackground(scene);
  drawHands(scene);
  drawBubble(scene);
  drawParticles(scene);
}

function drawBackground(scene: Scene): void {
  const { ctx, width, height, video, webcam, dim } = scene;
  if (webcam && video && video.readyState >= 2) {
    ctx.save();
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    drawCoverVideo(ctx, video, width, height);
    ctx.restore();
  } else {
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, "#2a2038");
    sky.addColorStop(0.48, "#1a1424");
    sky.addColorStop(1, "#0d1218");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    drawDuskMotes(ctx, width, height, scene.time);
  }

  ctx.fillStyle = `rgba(8, 6, 12, ${dim})`;
  ctx.fillRect(0, 0, width, height);

  const vignette = ctx.createRadialGradient(
    width * 0.5,
    height * 0.48,
    Math.min(width, height) * 0.18,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.72,
  );
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(4,3,8,0.62)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);
}

function drawCoverVideo(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  width: number,
  height: number,
): void {
  const vw = video.videoWidth || width;
  const vh = video.videoHeight || height;
  const videoAspect = vw / vh;
  const canvasAspect = width / height;
  let dw = width;
  let dh = height;
  let ox = 0;
  let oy = 0;
  if (canvasAspect > videoAspect) {
    dh = width / videoAspect;
    oy = (height - dh) / 2;
  } else {
    dw = height * videoAspect;
    ox = (width - dw) / 2;
  }
  ctx.drawImage(video, ox, oy, dw, dh);
}

function drawDuskMotes(ctx: CanvasRenderingContext2D, width: number, height: number, time: number): void {
  ctx.save();
  for (let i = 0; i < 28; i += 1) {
    const x = ((i * 97) % width) + Math.sin(time * 0.2 + i) * 12;
    const y = ((i * 53) % height) + Math.cos(time * 0.16 + i) * 10;
    ctx.fillStyle = `rgba(255, 230, 200, ${0.04 + (i % 5) * 0.012})`;
    ctx.beginPath();
    ctx.arc(x, y, 1.2 + (i % 3), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawHands(scene: Scene): void {
  const { ctx, hands } = scene;
  for (const hand of hands) {
    if (!hand.present) continue;
    const glow = ctx.createRadialGradient(hand.x, hand.y, 3, hand.x, hand.y, 86);
    glow.addColorStop(0, "rgba(255, 244, 228, 0.72)");
    glow.addColorStop(0.28, "rgba(255, 214, 170, 0.28)");
    glow.addColorStop(0.62, "rgba(158, 240, 255, 0.12)");
    glow.addColorStop(1, "rgba(158, 240, 255, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(hand.x, hand.y, 86, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 236, 214, 0.35)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(hand.x, hand.y, 16, 0, Math.PI * 2);
    ctx.stroke();
  }
}

let filmCanvas: HTMLCanvasElement | null = null;
let filmCtx: CanvasRenderingContext2D | null = null;

function drawBubble(scene: Scene): void {
  const { ctx, world, settings } = scene;
  if ((world.phase !== "held" && world.phase !== "float") || world.contour.length < 3) return;

  drawBubbleShadow(ctx, world);

  traceContour(ctx, world);
  ctx.save();
  ctx.clip();
  if (scene.webcam) drawRefraction(scene);
  drawSoapFilm(ctx, world, settings.iridescence);
  drawFresnelShade(ctx, world);
  ctx.restore();

  drawThinRim(ctx, world, settings.iridescence);
  drawSpecular(ctx, world);
}

function drawBubbleShadow(ctx: CanvasRenderingContext2D, world: BubbleWorld): void {
  ctx.save();
  ctx.translate(world.x, world.y + world.halfThick * 0.18);
  ctx.rotate(world.angle);
  const shadow = ctx.createRadialGradient(0, 0, world.halfThick * 0.2, 0, 0, world.halfLen * 1.05);
  shadow.addColorStop(0, "rgba(0, 0, 0, 0.1)");
  shadow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.ellipse(0, 0, world.halfLen * 1.02, world.halfThick * 0.92, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawRefraction(scene: Scene): void {
  const { ctx, world } = scene;
  ctx.save();
  ctx.translate(world.x, world.y);
  ctx.scale(1.14, 1.14);
  ctx.translate(-world.x, -world.y - world.halfThick * 0.04);
  drawBackground({ ...scene, dim: Math.max(0.04, scene.dim * 0.45) });
  ctx.restore();
  ctx.save();
  ctx.fillStyle = "rgba(226, 238, 255, 0.07)";
  ctx.fillRect(world.x - world.halfLen * 1.2, world.y - world.halfThick * 1.2, world.halfLen * 2.4, world.halfThick * 2.4);
  ctx.restore();
}

function drawSoapFilm(ctx: CanvasRenderingContext2D, world: BubbleWorld, iris: number): void {
  const pad = 4;
  const cssW = Math.ceil(world.halfLen * 2 + pad * 2);
  const cssH = Math.ceil(world.halfThick * 2 + pad * 2);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pixelW = Math.max(2, Math.ceil(cssW * dpr));
  const pixelH = Math.max(2, Math.ceil(cssH * dpr));
  if (!filmCanvas) {
    filmCanvas = document.createElement("canvas");
    filmCtx = filmCanvas.getContext("2d");
  }
  if (!filmCtx) return;
  if (filmCanvas.width !== pixelW || filmCanvas.height !== pixelH) {
    filmCanvas.width = pixelW;
    filmCanvas.height = pixelH;
  }

  const image = filmCtx.createImageData(pixelW, pixelH);
  const data = image.data;
  const time = world.time;
  const stretch = world.stretch;
  const tension = world.tension;

  for (let py = 0; py < pixelH; py += 1) {
    const ly = (py / dpr - cssH / 2) / Math.max(1, world.halfThick);
    for (let px = 0; px < pixelW; px += 1) {
      const lx = (px / dpr - cssW / 2) / Math.max(1, world.halfLen);
      const r2 = lx * lx + ly * ly;
      const i = (py * pixelW + px) * 4;
      if (r2 >= 1) {
        data[i + 3] = 0;
        continue;
      }
      const r = Math.sqrt(r2);
      const nz = Math.sqrt(Math.max(0, 1 - r2));
      const fresnel = (1 - nz) ** 2.4;
      const edgeFade = r > 0.9 ? Math.max(0, (1 - r) / 0.1) : 1;
      const swirl =
        Math.sin(lx * 4.2 + time * 0.55 + stretch) * 0.5 +
        Math.cos(ly * 3.6 - time * 0.42) * 0.38 +
        Math.sin((lx * 1.4 + ly * 2.1) * 2.6 + time * 0.85) * 0.28;
      const thickness = 0.22 + swirl * 0.18 + (1 - nz) * 0.55 + stretch * 0.12 + tension * 0.08;
      const hue = ((thickness * 420 + time * 18) % 360 + 360) % 360;
      const [red, green, blue] = hslToRgb(hue, 0.78, 0.62);
      const rim = Math.max(0, (r - 0.58) / 0.42);
      const film = fresnel * 0.18 + rim * rim * 0.82;
      const alpha = Math.min(0.82, film * iris * edgeFade);
      data[i] = red;
      data[i + 1] = green;
      data[i + 2] = blue;
      data[i + 3] = Math.round(alpha * 255);
    }
  }
  filmCtx.putImageData(image, 0, 0);

  ctx.save();
  ctx.translate(world.x, world.y);
  ctx.rotate(world.angle);
  ctx.globalCompositeOperation = "source-over";
  ctx.drawImage(filmCanvas, -cssW / 2, -cssH / 2, cssW, cssH);
  ctx.restore();
}

function drawFresnelShade(ctx: CanvasRenderingContext2D, world: BubbleWorld): void {
  ctx.save();
  ctx.translate(world.x, world.y);
  ctx.rotate(world.angle);
  const shade = ctx.createRadialGradient(0, 0, world.halfThick * 0.18, 0, 0, Math.max(world.halfLen, world.halfThick));
  shade.addColorStop(0, "rgba(255, 255, 255, 0)");
  shade.addColorStop(0.78, "rgba(255, 255, 255, 0)");
  shade.addColorStop(0.93, "rgba(255, 255, 255, 0.06)");
  shade.addColorStop(1, "rgba(255, 255, 255, 0.16)");
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.ellipse(0, 0, world.halfLen, world.halfThick, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawThinRim(ctx: CanvasRenderingContext2D, world: BubbleWorld, iris: number): void {
  const pts = world.contour;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = `rgba(255, 255, 255, ${0.28 + iris * 0.18})`;
  ctx.lineWidth = 1.15;
  traceContour(ctx, world);
  ctx.stroke();
  for (let i = 0; i < pts.length; i += 2) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const hue = (i / pts.length) * 280 + world.time * 28 + world.stretch * 36;
    ctx.strokeStyle = hsla(hue, 78, 78, 0.16 + iris * 0.22);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
}

function traceContour(ctx: CanvasRenderingContext2D, world: BubbleWorld): void {
  const pts = world.contour;
  ctx.beginPath();
  ctx.moveTo((pts[0].x + pts[pts.length - 1].x) / 2, (pts[0].y + pts[pts.length - 1].y) / 2);
  for (let i = 0; i < pts.length; i += 1) {
    const current = pts[i];
    const next = pts[(i + 1) % pts.length];
    ctx.quadraticCurveTo(current.x, current.y, (current.x + next.x) / 2, (current.y + next.y) / 2);
  }
  ctx.closePath();
}

function drawSpecular(ctx: CanvasRenderingContext2D, world: BubbleWorld): void {
  ctx.save();
  ctx.translate(world.x, world.y);
  ctx.rotate(world.angle);

  const primary = ctx.createRadialGradient(
    -world.halfLen * 0.3,
    -world.halfThick * 0.34,
    1,
    -world.halfLen * 0.26,
    -world.halfThick * 0.3,
    world.halfLen * 0.22,
  );
  primary.addColorStop(0, "rgba(255,255,255,0.92)");
  primary.addColorStop(0.35, "rgba(255,255,255,0.38)");
  primary.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = primary;
  ctx.beginPath();
  ctx.ellipse(-world.halfLen * 0.28, -world.halfThick * 0.32, world.halfLen * 0.2, world.halfThick * 0.1, -0.65, 0, Math.PI * 2);
  ctx.fill();

  const secondary = ctx.createRadialGradient(
    world.halfLen * 0.26,
    world.halfThick * 0.28,
    1,
    world.halfLen * 0.26,
    world.halfThick * 0.28,
    world.halfLen * 0.12,
  );
  secondary.addColorStop(0, "rgba(255,255,255,0.38)");
  secondary.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = secondary;
  ctx.beginPath();
  ctx.ellipse(world.halfLen * 0.26, world.halfThick * 0.28, world.halfLen * 0.1, world.halfThick * 0.05, 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawParticles(scene: Scene): void {
  const { ctx, world } = scene;
  for (const wave of world.shockwaves) {
    ctx.strokeStyle = `rgba(210, 245, 255, ${wave.life * 0.7})`;
    ctx.lineWidth = 2.5 + wave.life * 4;
    ctx.beginPath();
    ctx.arc(wave.x, wave.y, wave.radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const p of world.particles) {
    const alpha = Math.max(0, p.life);
    if (p.kind === "mist") {
      ctx.fillStyle = hsla(p.hue, 70, 82, alpha * 0.2);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (1.05 - p.life * 0.15), 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === "spark") {
      ctx.fillStyle = hsla(p.hue, 95, 80, alpha);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.7, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const radius = p.size * (0.7 + alpha * 0.4);
      ctx.fillStyle = hsla(p.hue, 70, 80, alpha * 0.12);
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = hsla(p.hue, 85, 78, alpha * 0.85);
      ctx.lineWidth = 1.15;
      ctx.stroke();
      ctx.strokeStyle = `rgba(255,255,255,${alpha * 0.45})`;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius * 0.72, -0.8, 0.6);
      ctx.stroke();
    }
  }
}

function hsla(h: number, s: number, l: number, a: number): string {
  return `hsla(${((h % 360) + 360) % 360} ${s}% ${l}% / ${a})`;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = h / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    let value = t;
    if (value < 0) value += 1;
    if (value > 1) value -= 1;
    if (value < 1 / 6) return p + (q - p) * 6 * value;
    if (value < 1 / 2) return q;
    if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
    return p;
  };
  return [
    Math.round(channel(hue + 1 / 3) * 255),
    Math.round(channel(hue) * 255),
    Math.round(channel(hue - 1 / 3) * 255),
  ];
}

export function drawIdlePreview(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
): void {
  const world = previewWorld(width, height, time);
  drawScene({
    ctx,
    width,
    height,
    video: null,
    webcam: false,
    dim: 0.28,
    hands: [
      { x: world.x - 112, y: world.y + 8, vx: 0, vy: 0, present: true, tipX: 0, tipY: 0, span: 50 },
      { x: world.x + 112, y: world.y + 8, vx: 0, vy: 0, present: true, tipX: 0, tipY: 0, span: 50 },
    ],
    world,
    settings: { popStretch: 2.25, iridescence: 0.9, wobble: 0.8, dim: 0.28 },
    time,
  });
}

function previewWorld(width: number, height: number, time: number): BubbleWorld {
  const world = {
    phase: "held" as const,
    x: width * 0.5,
    y: height * 0.28 + Math.sin(time * 0.8) * 6,
    vx: 0,
    vy: 0,
    angle: Math.sin(time * 0.4) * 0.08,
    halfLen: 96 + Math.sin(time * 1.1) * 2.4,
    halfThick: 92 + Math.cos(time * 1.2) * 2.2,
    stretch: 1.05,
    tension: 0.1,
    wobbleEnergy: 0.3,
    time,
    contour: [] as { x: number; y: number }[],
    particles: [],
    shockwaves: [],
  };
  for (let i = 0; i < 72; i += 1) {
    const theta = (i / 72) * Math.PI * 2;
    const radial = 1 + Math.sin(theta * 3 + time * 2) * 0.04;
    const lx = Math.cos(theta) * world.halfLen * radial;
    const ly = Math.sin(theta) * world.halfThick * radial;
    const c = Math.cos(world.angle);
    const s = Math.sin(world.angle);
    world.contour.push({
      x: world.x + lx * c - ly * s,
      y: world.y + lx * s + ly * c,
    });
  }
  return world as unknown as BubbleWorld;
}
