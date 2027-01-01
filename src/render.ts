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
  soap = mix(soap, vec3(0.93, 0.78, 0.46), smoothstep(540.0, 300.0, thickness) * (0.35 + uTension * 0.65));
  float black = smoothstep(110.0, 36.0, thickness);
  soap *= 1.0 - black * 0.78;
  return soap;
}

void main() {
  vec2 uv = vec2(vWorld.x / uRes.x, 1.0 - vWorld.y / uRes.y);
  vec2 local = (vWorld - uCenter) / max(10.0, uRadius);
  float r = length(local);
  float ang = atan(local.y, local.x);
  float delta = abs(atan(sin(ang - uRupture), cos(ang - uRupture)));
  if (uHole > 0.001 && delta < uHole * 3.14159265) discard;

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

  float rim = smoothstep(0.62, 0.995, r);
  float filmAmt = (0.16 + fresnel * 0.42 + rim * 0.46 + n * 0.03 + uTension * 0.16) * uIris;
  vec3 color = mix(bg, film, filmAmt);
  color = mix(color, bg, (1.0 - fresnel) * 0.08);
  color += film * (fresnel * 0.12 + rim * 0.2) * uIris;

  vec2 light = normalize(vec2(-0.36, -0.84) + uVel * 0.0006);
  float ndotl = max(0.0, dot(normalize(vec3(local, nz + 0.1)), normalize(vec3(light, 0.92))));
  float spec = pow(ndotl, 220.0);
  float bloom = pow(ndotl, 18.0);
  color += vec3(1.0, 0.995, 0.98) * spec * (0.86 + uExposure * 0.16);
  color += vec3(1.0, 0.985, 0.96) * bloom * 0.11;

  color += film * rim * 0.22 * uIris;
  color *= 1.0 - smoothstep(0.4, 1.08, local.y) * 0.03;
  color *= 1.0 - rim * 0.04;

  float leftNear = 1.0 - smoothstep(uRadius * 0.04, uRadius * 0.48, distance(vWorld, uLeftContact));
  float rightNear = 1.0 - smoothstep(uRadius * 0.04, uRadius * 0.48, distance(vWorld, uRightContact));
  float contactBand = max(leftNear, rightNear) * smoothstep(0.18, 0.98, r);
  color *= 1.0 - contactBand * 0.34;
  color += film * contactBand * 0.16 * uIris;

  if (uHole > 0.001) {
    float rimHole = 1.0 - smoothstep(0.0, 0.22, delta - uHole * 3.14159265);
    color += vec3(0.95, 0.97, 1.0) * rimHole * 0.24;
  }

  color *= 0.97 + uExposure * 0.08;
  float alpha = 0.28 + fresnel * 0.36 + rim * 0.38 + n * 0.015 + contactBand * 0.12;
  alpha *= 0.94 + uIris * 0.04;
  gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.92));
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
        this.drawContactRim(film);
        this.drawSpill(scene, film);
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
      const reach = Math.max(12, Math.min(26, film.radius * 0.18));
      this.drawSoftDisk(point.x, point.y + 1.6, reach, [0.04, 0.024, 0.016], 0.34);
    }
    void scene;
  }

  private drawContactRim(film: SoapFilm): void {
    const contacts = [...film.leftContacts, ...film.rightContacts];
    for (const point of contacts) {
      const near = Math.hypot(point.x - film.cx, point.y - film.cy);
      if (near > film.radius * 1.5) continue;
      const reach = Math.max(7, Math.min(13, film.radius * 0.08));
      this.drawSoftDisk(point.x, point.y + 0.3, reach, [0.04, 0.022, 0.014], 0.1);
    }
  }

  private drawSpill(scene: Scene, film: SoapFilm): void {
    const phase = film.swirl * 1.7 + scene.time * 0.8;
    const tint: [number, number, number] = [
      0.62 + 0.16 * Math.sin(phase),
      0.7 + 0.12 * Math.sin(phase + 2.1),
      0.78 + 0.1 * Math.sin(phase + 4.2),
    ];
    const contacts = [...film.leftContacts, ...film.rightContacts];
    for (const point of contacts) {
      const near = Math.hypot(point.x - film.cx, point.y - film.cy);
      const falloff = Math.max(0, 1 - Math.abs(near - film.radius) / Math.max(16, film.radius * 0.34));
      if (falloff <= 0.18) continue;
      const radius = Math.max(16, Math.min(40, film.radius * 0.3)) * (0.9 + falloff * 0.16);
      this.drawSoftDisk(point.x, point.y, radius, tint, 0.2 * falloff, true);
    }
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
      const alpha = Math.max(0, p.life) * (p.kind === "mist" ? 0.16 : 0.72);
      const size = p.size * (p.kind === "mist" ? 1.6 : 1.15);
      const shade = p.kind === "mist" ? 0.86 : 0.93;
      this.drawFan(circlePoints(p.x, p.y, size, 8), p.x, p.y, [shade, shade, shade * 0.98], alpha);
    }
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
