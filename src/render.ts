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
  debug?: boolean;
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
  color *= 1.0 - uDim * (uWebcam > 0.5 ? 0.06 : 0.16);
  float vig = smoothstep(0.34, 0.96, length((vWorld / uRes) - vec2(0.5, 0.48)));
  color *= 1.0 - vig * (uWebcam > 0.5 ? 0.04 : 0.1);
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
uniform float uRadius;
uniform float uShrink;
uniform float uSwirl;
uniform float uHole;
uniform float uRupture;
uniform float uFade;
uniform float uExposure;
uniform float uDim;
uniform float uWebcam;
uniform vec2 uLeftContact;
uniform vec2 uRightContact;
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

vec3 wavelengthRgb(float lambda) {
  float r = clamp(1.6 - abs(lambda - 610.0) / 70.0, 0.0, 1.0);
  float g = clamp(1.6 - abs(lambda - 545.0) / 70.0, 0.0, 1.0);
  float b = clamp(1.6 - abs(lambda - 460.0) / 70.0, 0.0, 1.0);
  return vec3(r, g, b);
}

vec3 thinFilm(float thickness, float cosTheta) {
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  for (int i = 0; i < 8; i += 1) {
    float lambda = 420.0 + float(i) * 38.0;
    float phase = 4.0 * 3.14159265 * 1.33 * thickness * cosTheta / lambda;
    float refl = 0.5 - 0.5 * cos(phase);
    vec3 rgb = wavelengthRgb(lambda);
    sum += rgb * refl;
    weight += (rgb.r + rgb.g + rgb.b) / 3.0;
  }
  vec3 soap = sum / max(0.001, weight);
  soap = mix(soap, vec3(0.9, 0.93, 0.97), smoothstep(540.0, 300.0, thickness) * 0.08);
  float thin = smoothstep(140.0, 48.0, thickness);
  soap = mix(soap, vec3(0.78, 0.86, 0.92), thin * 0.18);
  return soap;
}

void main() {
  vec2 uv = vec2(vWorld.x / uRes.x, 1.0 - vWorld.y / uRes.y);
  vec2 local = (vWorld - uCenter) / max(10.0, uRadius);
  float r = length(local);
  vec2 holeOrigin = vec2(cos(uRupture), sin(uRupture)) * 0.98;
  float holeDist = length(local - holeOrigin);
  float holeR = uHole * 2.25;
  if (uHole > 0.001 && holeDist < holeR) discard;

  float nz = sqrt(max(0.0, 1.0 - min(r, 0.985) * min(r, 0.985)));
  float fresnel = pow(1.0 - nz, 2.15);

  vec2 flow = local * 2.1 + uVel * 0.003 + vec2(cos(uSwirl), sin(uSwirl)) * 0.35;
  flow += vec2(uTime * 0.04, -uTime * 0.07);
  float n = noise(flow) * 0.55 + noise(flow * 2.2 + 5.7) * 0.3 + noise(flow * 4.4) * 0.15;
  float drain = smoothstep(-0.85, 1.05, local.y);
  float thickness = 620.0 - drain * 240.0 + (n - 0.5) * 150.0 - uTension * 280.0 - uShrink * 70.0;
  thickness += sin(local.x * 6.0 + uSwirl * 2.0) * 22.0;
  thickness = max(24.0, thickness);

  vec2 dir = normalize(local + 0.0001);
  float lensPx = uRadius * (1.18 + fresnel * 0.74 + r * r * 0.46 + n * 0.08);
  vec2 warp = vec2(dir.x * lensPx / uRes.x, -dir.y * lensPx / uRes.y);
  vec2 uvR = clamp(uv + warp * 1.22, 0.001, 0.999);
  vec2 uvG = clamp(uv + warp * 1.0, 0.001, 0.999);
  vec2 uvB = clamp(uv + warp * 0.78, 0.001, 0.999);
  vec3 bg = vec3(
    texture2D(uBg, uvR).r,
    texture2D(uBg, uvG).g,
    texture2D(uBg, uvB).b
  );
  vec3 rawBg = texture2D(uBg, uv).rgb;
  bg = mix(rawBg, bg, 1.0);
  float sceneLuma = dot(rawBg, vec3(0.299, 0.587, 0.114));
  bg = mix(bg, bg * (0.98 + uExposure * 0.06) + sceneLuma * 0.008, 0.08);
  if (uWebcam > 0.5) {
    bg *= 1.0 - uDim * 0.04;
    float vig = smoothstep(0.34, 0.96, length((vWorld / uRes) - vec2(0.5, 0.48)));
    bg *= 1.0 - vig * 0.03;
  }
  vec3 film = thinFilm(thickness, max(0.18, nz));

  float rim = smoothstep(0.968, 0.988, r) * (1.0 - smoothstep(0.996, 1.01, r));
  float filmAmt = (0.16 + fresnel * 0.2 + rim * 0.1 + n * 0.012 + uTension * 0.04) * uIris;
  vec3 color = mix(bg, film, filmAmt);
  color = mix(color, bg, (1.0 - fresnel) * 0.22);
  color += film * (fresnel * 0.025 + rim * 0.035) * uIris;

  vec2 light = normalize(vec2(-0.36, -0.84) + uVel * 0.0006);
  float ndotl = max(0.0, dot(normalize(vec3(local, nz + 0.1)), normalize(vec3(light, 0.92))));
  float spec = pow(ndotl, 520.0);
  float softSpec = pow(max(0.0, dot(normalize(vec3(local, nz + 0.08)), normalize(vec3(-light.x * 0.4, -0.2, 0.9)))), 180.0);
  color += vec3(0.92, 0.95, 0.98) * min(spec * 0.12, 0.055);
  color += vec3(0.86, 0.9, 0.95) * min(softSpec * 0.03, 0.016);

  float leftNear = 1.0 - smoothstep(uRadius * 0.04, uRadius * 0.36, distance(vWorld, uLeftContact));
  float rightNear = 1.0 - smoothstep(uRadius * 0.04, uRadius * 0.36, distance(vWorld, uRightContact));
  float contactBand = max(leftNear, rightNear) * smoothstep(0.28, 0.98, r);
  color *= 1.0 - contactBand * 0.08;

  if (uHole > 0.001) {
    float rimHole = 1.0 - smoothstep(0.0, 0.028, abs(holeDist - holeR));
    color = mix(color, film, rimHole * 0.42);
    color += vec3(0.78, 0.86, 0.92) * rimHole * 0.05;
  }

  float alpha = 0.28 + fresnel * 0.16 + rim * 0.1 + n * 0.01 + contactBand * 0.02;
  if (uHole > 0.001) alpha = max(alpha, 0.34);
  alpha *= 0.96 + uIris * 0.02;
  alpha *= clamp(uFade, 0.0, 1.0);
  gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.58));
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

const DROP_FRAG = `
precision highp float;
uniform vec2 uCenter;
uniform float uRadius;
uniform vec3 uColor;
uniform float uAlpha;
uniform float uMist;
varying vec2 vWorld;
void main() {
  vec2 local = (vWorld - uCenter) / max(uRadius, 0.6);
  float d = length(local);
  if (d > 1.0) discard;
  float body = smoothstep(1.0, 0.42, d);
  float core = smoothstep(0.62, 0.05, d);
  float glint = smoothstep(0.34, 0.0, length(local - vec2(-0.28, -0.3)));
  vec3 color = mix(uColor, vec3(0.82, 0.9, 0.96), glint * (uMist > 0.5 ? 0.15 : 0.48));
  float alpha = uAlpha * (uMist > 0.5 ? body * 0.62 : body * 0.88 + core * 0.34);
  gl_FragColor = vec4(color, alpha);
}
`;

export class FilmRenderer {
  private gl: WebGLRenderingContext;
  private bgProg: WebGLProgram;
  private filmProg: WebGLProgram;
  private particleProg: WebGLProgram;
  private dropProg: WebGLProgram;
  private quad: WebGLBuffer;
  private mesh: WebGLBuffer;
  private bgTex: WebGLTexture;
  private scratch: HTMLCanvasElement;
  private scratchCtx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private exposure = 0.7;
  private additive = false;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl", { alpha: false, antialias: true, premultipliedAlpha: false });
    if (!gl) throw new Error("WebGL unavailable");
    this.gl = gl;
    this.bgProg = makeProgram(gl, VERT, BG_FRAG);
    this.filmProg = makeProgram(gl, VERT, FILM_FRAG);
    this.particleProg = makeProgram(gl, VERT, PARTICLE_FRAG);
    this.dropProg = makeProgram(gl, VERT, DROP_FRAG);
    this.quad = gl.createBuffer()!;
    this.mesh = gl.createBuffer()!;
    this.bgTex = makeTexture(gl);
    this.scratch = document.createElement("canvas");
    const ctx = this.scratch.getContext("2d", { alpha: false, willReadFrequently: true });
    if (!ctx) throw new Error("Scratch canvas unavailable");
    this.scratchCtx = ctx;
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.additive = false;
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
    for (const film of scene.world.films) {
      if ((film.alive || film.retract > 0) && film.contour.length > 2) {
        this.drawContact(scene, film);
        this.drawFilm(scene, film);
      }
    }
    if (scene.debug) this.drawDebug(scene);
    this.drawParticles(scene);
  }

  private uploadBackground(scene: Scene): void {
    const maxW = 1080;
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
      if ((scene.time * 4) % 1 < 0.12) this.sampleExposure();
    } else {
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#2a2038");
      sky.addColorStop(0.48, "#1a1424");
      sky.addColorStop(1, "#0d1218");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      this.exposure = 0.55;
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.scratch);
  }

  private sampleExposure(): void {
    const w = this.scratch.width;
    const h = this.scratch.height;
    const sample = this.scratchCtx.getImageData(Math.floor(w * 0.28), Math.floor(h * 0.42), 28, 20).data;
    let sum = 0;
    for (let i = 0; i < sample.length; i += 4) sum += (sample[i] + sample[i + 1] + sample[i + 2]) / 3;
    this.exposure = Math.min(1, Math.max(0.28, sum / (sample.length / 4) / 255));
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

  private drawContact(scene: Scene, film: SoapFilm): void {
    const contacts = [...film.leftContacts, ...film.rightContacts];
    for (const point of contacts) {
      const near = Math.hypot(point.x - film.cx, point.y - film.cy);
      if (near > film.radius * 1.55) continue;
      const reach = Math.max(8, Math.min(16, film.radius * 0.1));
      this.drawSoftDisk(point.x, point.y + 1.2, reach, [0.05, 0.03, 0.02], 0.16);
    }
    void scene;
  }

  private drawDebug(scene: Scene): void {
    for (const hand of scene.hands) {
      if (!hand.present) continue;
      this.drawFan(circlePoints(hand.rawX, hand.rawY, 7, 10), hand.rawX, hand.rawY, [1, 0.3, 0.3], 0.9);
      this.drawFan(circlePoints(hand.x, hand.y, 6, 10), hand.x, hand.y, [0.3, 1, 0.55], 0.9);
      for (const point of hand.landmarks) {
        this.drawFan(circlePoints(point.x, point.y, 2.4, 8), point.x, point.y, [0.55, 0.85, 1], 0.7);
      }
    }
    const film = scene.world.films[0];
    if (film?.alive) {
      this.drawFan(circlePoints(film.cx, film.cy, 5, 10), film.cx, film.cy, [1, 1, 0.3], 0.9);
      for (const point of [...film.leftContacts, ...film.rightContacts]) {
        this.drawFan(circlePoints(point.x, point.y, 4, 8), point.x, point.y, [1, 0.55, 0.2], 0.85);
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
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uRadius"), Math.max(12, film.radius || Math.sqrt(Math.max(1, film.area) / Math.PI)));
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uShrink"), film.shrink);
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uSwirl"), film.swirl);
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uHole"), film.hole);
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uRupture"), film.ruptureAngle);
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uFade"), film.fade);
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uExposure"), this.exposure);
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uDim"), scene.dim);
    gl.uniform1f(gl.getUniformLocation(this.filmProg, "uWebcam"), scene.webcam ? 1 : 0);
    gl.uniform2f(gl.getUniformLocation(this.filmProg, "uLeftContact"), film.leftAnchorX, film.leftAnchorY);
    gl.uniform2f(gl.getUniformLocation(this.filmProg, "uRightContact"), film.rightAnchorX, film.rightAnchorY);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.uniform1i(gl.getUniformLocation(this.filmProg, "uBg"), 0);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, verts.length / 2);
  }

  private drawParticles(scene: Scene): void {
    for (const p of scene.world.particles) {
      const life = Math.max(0, p.life);
      if (p.kind === "mist") {
        this.drawDroplet(p.x, p.y, p.size * 1.45, [0.55, 0.66, 0.74], life * 0.55, true);
        continue;
      }
      const hue = ((p.hue % 360) + 360) % 360;
      const tint = hueTint(hue);
      this.drawDroplet(p.x, p.y + p.size * 0.16, p.size * 1.15, [0.12, 0.16, 0.22], life * 0.42, true);
      this.drawDroplet(p.x, p.y, p.size, tint, Math.min(0.96, life * 0.95), false);
    }
  }

  private drawDroplet(
    x: number,
    y: number,
    radius: number,
    color: [number, number, number],
    alpha: number,
    mist: boolean,
  ): void {
    const gl = this.gl;
    const pts = circlePoints(x, y, radius, 18);
    const verts = [x, y];
    for (const point of pts) verts.push(point.x, point.y);
    verts.push(pts[0].x, pts[0].y);
    gl.useProgram(this.dropProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    const loc = gl.getAttribLocation(this.dropProg, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(gl.getUniformLocation(this.dropProg, "uRes"), this.width, this.height);
    gl.uniform2f(gl.getUniformLocation(this.dropProg, "uCenter"), x, y);
    gl.uniform1f(gl.getUniformLocation(this.dropProg, "uRadius"), radius);
    gl.uniform3f(gl.getUniformLocation(this.dropProg, "uColor"), color[0], color[1], color[2]);
    gl.uniform1f(gl.getUniformLocation(this.dropProg, "uAlpha"), alpha);
    gl.uniform1f(gl.getUniformLocation(this.dropProg, "uMist"), mist ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, verts.length / 2);
  }

  private drawSoftDisk(
    x: number,
    y: number,
    radius: number,
    color: [number, number, number],
    alpha: number,
    additive = false,
  ): void {
    const gl = this.gl;
    if (additive !== this.additive) {
      gl.blendFunc(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      this.additive = additive;
    }
    const rings = 3;
    for (let i = rings; i >= 1; i -= 1) {
      const t = i / rings;
      this.drawFan(circlePoints(x, y, radius * t, 16), x, y, color, alpha * (additive ? 0.55 : 0.42) * (1.15 - t * 0.35));
    }
    if (this.additive) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      this.additive = false;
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
  const gap = 86 + Math.sin(time * 0.7) * 5;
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
  const settings = { popStretch: 2.25, iridescence: 0.9, wobble: 0.8, dim: 0.2 };
  for (let i = 0; i < 48; i += 1) {
    world.update([left, right], settings, 0.016, width, height, false);
  }
  renderer.draw({
    width,
    height,
    video: null,
    webcam: false,
    dim: 0.22,
    hands: [left, right],
    world,
    settings,
    time,
  });
}

function fanVertices(film: SoapFilm): number[] {
  const contour = film.contour.length >= 8 ? film.contour : circlePoints(film.cx, film.cy, Math.max(12, film.radius), 48);
  const verts = [film.cx, film.cy];
  for (const point of contour) verts.push(point.x, point.y);
  verts.push(contour[0].x, contour[0].y);
  return verts;
}

function hueTint(hue: number): [number, number, number] {
  const h = hue / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  if (h < 1) return [0.72, 0.62 + x * 0.18, 0.78];
  if (h < 2) return [0.62 + x * 0.12, 0.78, 0.86];
  if (h < 3) return [0.58, 0.74 + x * 0.1, 0.88];
  if (h < 4) return [0.62, 0.7, 0.78 + x * 0.12];
  if (h < 5) return [0.74, 0.66, 0.84];
  return [0.8, 0.7, 0.76];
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
