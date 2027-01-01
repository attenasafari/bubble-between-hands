import { fillDemoLandmarks } from "./handShape.ts";
import { FilmWorld, type SoapFilm } from "./film.ts";
import { emptyHand, type HandPointer, type Settings } from "./types.ts";

export type Scene = {
  width: number;
  height: number;
  video: HTMLVideoElement | null;
  webcam: boolean;
  dim: number;
  hands: [HandPointer, HandPointer];
  world: FilmWorld;
  settings: Settings;
  time: number;
};

const VERT = `
precision highp float;
attribute vec2 aPos;
uniform vec2 uRes;
varying vec2 vWorld;
void main() {
  vWorld = aPos;
  vec2 clip = vec2((aPos.x / uRes.x) * 2.0 - 1.0, 1.0 - (aPos.y / uRes.y) * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
}
`;

const BG_FRAG = `
precision highp float;
uniform sampler2D uBg;
uniform vec2 uRes;
uniform float uDim;
uniform float uWebcam;
varying vec2 vWorld;
void main() {
  vec2 uv = vec2(vWorld.x / uRes.x, 1.0 - vWorld.y / uRes.y);
  vec3 color;
  if (uWebcam > 0.5) {
    color = texture2D(uBg, uv).rgb;
  } else {
    float g = vWorld.y / uRes.y;
    color = mix(vec3(0.165, 0.125, 0.220), vec3(0.051, 0.071, 0.094), g);
    color = mix(vec3(0.165, 0.125, 0.220), color, smoothstep(0.0, 0.48, g));
  }
  color *= 1.0 - uDim;
  float vig = smoothstep(0.18, 0.78, length((vWorld / uRes) - vec2(0.5, 0.48)));
  color *= 1.0 - vig * 0.55;
  gl_FragColor = vec4(color, 1.0);
}
`;

const FILM_FRAG = `
precision highp float;
uniform sampler2D uBg;
uniform vec2 uRes;
uniform vec2 uCenter;
uniform vec2 uVel;
uniform float uTime;
uniform float uTension;
uniform float uIris;
uniform float uOpen;
uniform float uRadius;
varying vec2 vWorld;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec3 interference(float thickness) {
  float t = thickness;
  vec3 phase = 4.0 * 3.14159265 * 1.33 * t / vec3(650.0, 532.0, 460.0);
  vec3 band = 0.5 + 0.5 * cos(phase);
  vec3 soap = vec3(
    0.42 + 0.58 * band.r,
    0.34 + 0.62 * band.g,
    0.40 + 0.58 * band.b
  );
  soap = mix(soap, vec3(0.95, 0.78, 0.42), smoothstep(520.0, 280.0, t) * uTension);
  float black = smoothstep(90.0, 28.0, t);
  soap *= 1.0 - black * 0.72;
  return soap;
}

void main() {
  vec2 uv = vec2(vWorld.x / uRes.x, 1.0 - vWorld.y / uRes.y);
  vec2 local = (vWorld - uCenter) / max(12.0, uRadius);
  float r = length(local);
  float nz = sqrt(max(0.0, 1.0 - min(r, 0.98) * min(r, 0.98)));
  float fresnel = pow(1.0 - nz, 1.7);

  vec2 flow = local * 2.4 + uVel * 0.004 + vec2(uTime * 0.07, -uTime * 0.11);
  float n = noise(flow) * 0.55 + noise(flow * 2.3 + 8.1) * 0.3 + noise(flow * 4.7) * 0.15;
  float drain = smoothstep(-0.9, 1.1, local.y);
  float thickness = 510.0 - drain * 210.0 + (n - 0.5) * 180.0 - uTension * 190.0 - uOpen * 30.0;
  thickness += sin(local.x * 7.0 + uTime * (0.8 + uTension * 2.4)) * 28.0;

  vec2 refract = normalize(local + 0.0001) * (0.010 + fresnel * 0.028 + n * 0.008);
  vec3 bg = texture2D(uBg, uv + vec2(refract.x, -refract.y)).rgb;
  vec3 film = interference(thickness);

  vec3 color = mix(bg, film, (0.26 + fresnel * 0.32 + n * 0.14) * uIris);
  color += film * (0.1 + fresnel * 0.16) * uIris;

  vec2 light = normalize(vec2(-0.42, -0.78) + uVel * 0.0008);
  float spec = pow(max(0.0, dot(normalize(vec3(local, nz + 0.15)), normalize(vec3(light, 0.85)))), 28.0);
  color += vec3(1.0, 0.98, 0.94) * spec * 0.55;

  float rim = smoothstep(0.78, 0.99, r);
  color += vec3(0.95, 0.97, 1.0) * rim * 0.22;
  color += film * rim * 0.2 * uIris;

  float alpha = 0.24 + fresnel * 0.26 + rim * 0.18 + n * 0.08 + uTension * 0.08;
  alpha *= 0.55 + uIris * 0.45;
  gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.78));
}
`;

const PARTICLE_FRAG = `
precision highp float;
uniform vec3 uColor;
uniform float uAlpha;
void main() {
  gl_FragColor = vec4(uColor, uAlpha);
}
`;

export class FilmRenderer {
  private gl: WebGLRenderingContext;
  private bgProg: WebGLProgram;
  private filmProg: WebGLProgram;
  private particleProg: WebGLProgram;
  private quad: WebGLBuffer;
  private mesh: WebGLBuffer;
  private bgTex: WebGLTexture;
  private filmTex: WebGLTexture;
  private scratch: HTMLCanvasElement;
  private scratchCtx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl", { alpha: false, antialias: true, premultipliedAlpha: false });
    if (!gl) throw new Error("WebGL unavailable");
    this.gl = gl;
    this.bgProg = makeProgram(gl, VERT, BG_FRAG);
    this.filmProg = makeProgram(gl, VERT, FILM_FRAG);
    this.particleProg = makeProgram(gl, VERT, PARTICLE_FRAG);
    this.quad = gl.createBuffer()!;
    this.mesh = gl.createBuffer()!;
    this.bgTex = makeTexture(gl);
    this.filmTex = makeTexture(gl);
    this.scratch = document.createElement("canvas");
    const ctx = this.scratch.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Scratch canvas unavailable");
    this.scratchCtx = ctx;
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.gl.viewport(0, 0, Math.floor(width * dpr), Math.floor(height * dpr));
  }

  draw(scene: Scene): void {
    const gl = this.gl;
    this.uploadBackground(scene);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, Math.floor(this.width * this.dpr), Math.floor(this.height * this.dpr));
    this.drawBackground(scene);
    if (!scene.webcam) this.drawDemoHand(scene);
    this.captureFilmSource();
    for (const film of scene.world.films) {
      if (film.alive && film.contour.length > 2) this.drawFilm(scene, film);
    }
    this.drawParticles(scene);
  }

  private uploadBackground(scene: Scene): void {
    const maxW = 640;
    const scale = Math.min(1, maxW / Math.max(1, scene.width));
    const w = Math.max(2, Math.floor(scene.width * scale));
    const h = Math.max(2, Math.floor(scene.height * scale));
    if (this.scratch.width !== w || this.scratch.height !== h) {
      this.scratch.width = w;
      this.scratch.height = h;
    }
    const ctx = this.scratchCtx;
    if (scene.webcam && scene.video && scene.video.readyState >= 2) {
      ctx.save();
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
      drawCover(ctx, scene.video, w, h);
      ctx.restore();
    } else {
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#2a2038");
      sky.addColorStop(0.48, "#1a1424");
      sky.addColorStop(1, "#0d1218");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.scratch);
  }

  private drawBackground(scene: Scene): void {
    const gl = this.gl;
    gl.useProgram(this.bgProg);
    this.bindQuad(this.bgProg);
    gl.uniform2f(gl.getUniformLocation(this.bgProg, "uRes"), this.width, this.height);
    gl.uniform1f(gl.getUniformLocation(this.bgProg, "uDim"), scene.dim);
    gl.uniform1f(gl.getUniformLocation(this.bgProg, "uWebcam"), scene.webcam ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.uniform1i(gl.getUniformLocation(this.bgProg, "uBg"), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private captureFilmSource(): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.filmTex);
    gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 0, 0, Math.floor(this.width * this.dpr), Math.floor(this.height * this.dpr), 0);
  }

  private drawDemoHand(scene: Scene): void {
    for (const hand of scene.hands) {
      if (!hand.present) continue;
      this.drawFan(palmHull(hand), hand.x, hand.y, [0.55, 0.40, 0.34], 0.55);
      for (const finger of FINGERS) {
        for (let i = 0; i < finger.length - 1; i += 1) {
          const a = hand.landmarks[finger[i]];
          const b = hand.landmarks[finger[i + 1]];
          this.drawCapsule(a, b, hand.span * 0.11, [0.58, 0.42, 0.36], 0.62);
        }
      }
    }
  }

  private drawCapsule(
    a: { x: number; y: number },
    b: { x: number; y: number },
    radius: number,
    color: [number, number, number],
    alpha: number,
  ): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * radius;
    const ny = (dx / len) * radius;
    const pts = [
      { x: a.x + nx, y: a.y + ny },
      { x: b.x + nx, y: b.y + ny },
      { x: b.x - nx, y: b.y - ny },
      { x: a.x - nx, y: a.y - ny },
    ];
    this.drawFan(pts, (a.x + b.x) * 0.5, (a.y + b.y) * 0.5, color, alpha);
    this.drawFan(circlePoints(a.x, a.y, radius, 10), a.x, a.y, color, alpha);
    this.drawFan(circlePoints(b.x, b.y, radius * 0.92, 10), b.x, b.y, color, alpha);
  }

  private drawFilm(scene: Scene, film: SoapFilm): void {
    const gl = this.gl;
    const verts = fanVertices(film);
    gl.useProgram(this.filmProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    const loc = gl.getAttribLocation(this.filmProg, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(gl.getUniformLocation(this.filmProg, "uRes"), this.width, this.height);
    gl.uniform2f(gl.getUniformLocation(this.filmProg, "uCenter"), film.cx, film.cy);
    gl.uniform2f(gl.getUniformLocation(this.filmProg, "uVel"), film.vx, film.vy);
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uTime"), scene.time);
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uTension"), film.tension);
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uIris"), scene.settings.iridescence);
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uOpen"), Math.min(1, film.stretch / 3));
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uRadius"), Math.max(16, Math.sqrt(Math.max(1, film.area) / Math.PI)));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.filmTex);
    gl.uniform1i(gl.getUniformLocation(this.filmProg, "uBg"), 0);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, verts.length / 2);
  }

  private drawParticles(scene: Scene): void {
    for (const p of scene.world.particles) {
      const alpha = Math.max(0, p.life) * (p.kind === "mist" ? 0.22 : 0.85);
      const size = p.size * (p.kind === "mist" ? 1.8 : 1.35);
      const hue = p.hue / 360;
      this.drawFan(circlePoints(p.x, p.y, size, 10), p.x, p.y, hsl(hue, 0.55, 0.78), alpha);
    }
  }

  private drawFan(points: { x: number; y: number }[], cx: number, cy: number, color: [number, number, number], alpha: number): void {
    const gl = this.gl;
    const verts = [cx, cy];
    for (const point of points) verts.push(point.x, point.y);
    verts.push(points[0].x, points[0].y);
    gl.useProgram(this.particleProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    const loc = gl.getAttribLocation(this.particleProg, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(gl.getUniformLocation(this.particleProg, "uRes"), this.width, this.height);
    gl.uniform3f(gl.getUniformLocation(this.particleProg, "uColor"), color[0], color[1], color[2]);
    gl.uniform1f(gl.getUniformLocation(this.particleProg, "uAlpha"), alpha);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, verts.length / 2);
  }

  private bindQuad(program: WebGLProgram): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, this.width, 0, 0, this.height, this.width, this.height]),
      gl.DYNAMIC_DRAW,
    );
    const loc = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  }
}

export function drawIdlePreview(renderer: FilmRenderer, width: number, height: number, time: number): void {
  const left = emptyHand();
  const right = emptyHand();
  const gap = 78 + Math.sin(time * 0.7) * 4;
  left.present = true;
  right.present = true;
  left.x = width * 0.5 - gap / 2;
  right.x = width * 0.5 + gap / 2;
  left.y = height * 0.3;
  right.y = height * 0.3;
  left.span = 64;
  right.span = 64;
  left.openness = 0.9;
  right.openness = 0.9;
  fillDemoLandmarks(left, 0.9, 0.65);
  fillDemoLandmarks(right, 0.9, -0.65);
  const world = new FilmWorld();
  const settings = { popStretch: 2.25, iridescence: 0.9, wobble: 0.8, dim: 0.28 };
  for (let i = 0; i < 36; i += 1) {
    world.update([left, right], settings, 0.016, width, height, false);
  }
  renderer.draw({
    width,
    height,
    video: null,
    webcam: false,
    dim: 0.28,
    hands: [left, right],
    world,
    settings,
    time,
  });
}

function fanVertices(film: SoapFilm): number[] {
  const verts = [film.cx, film.cy];
  for (const point of film.contour) verts.push(point.x, point.y);
  verts.push(film.contour[0].x, film.contour[0].y);
  return verts;
}

const FINGERS = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];

function palmHull(hand: HandPointer): { x: number; y: number }[] {
  const ids = [0, 1, 2, 5, 9, 13, 17];
  return ids.map((id) => hand.landmarks[id]);
}

function circlePoints(x: number, y: number, r: number, n: number): { x: number; y: number }[] {
  const pts = [];
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2;
    pts.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r });
  }
  return pts;
}

function drawCover(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, width: number, height: number): void {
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

function makeTexture(gl: WebGLRenderingContext): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([20, 16, 24, 255]));
  return tex;
}

function makeProgram(gl: WebGLRenderingContext, vert: string, frag: string): WebGLProgram {
  const program = gl.createProgram()!;
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vert));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || "Program link failed");
  }
  return program;
}

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || "Shader compile failed");
  }
  return shader;
}

function hsl(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 1) + 1) % 1;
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
  return [channel(hue + 1 / 3), channel(hue), channel(hue - 1 / 3)];
}
