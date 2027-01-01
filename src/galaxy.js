import * as THREE from "three";
import { nowMs } from "./clock.js";

const STATUS_COLOR = {
  Idea: new THREE.Color("#8d6a38"),
  Draft: new THREE.Color("#c4844a"),
  Review: new THREE.Color("#e0c27a"),
  Accepted: new THREE.Color("#f0e2c0"),
  Implemented: new THREE.Color("#d5dde4"),
  Activated: new THREE.Color("#fff6e4"),
  Living: new THREE.Color("#e8dcc8"),
  Stagnant: new THREE.Color("#6e675e"),
  Withdrawn: new THREE.Color("#5a4038"),
};

const OPEN_COLOR = new THREE.Color("#d5ddd8");

const STATUS_INDEX = {
  Idea: 0,
  Draft: 1,
  Review: 2,
  Accepted: 3,
  Implemented: 4,
  Activated: 5,
  Living: 6,
  Stagnant: 7,
  Withdrawn: 8,
};

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export function shieldStyle(proposal) {
  const open = proposal.origin === "open-pr";
  if (proposal.status === "Activated" && !open) {
    return { opacity: 0.72, slots: 7, filled: 7, size: 1.55, hollow: false, color: 0xe7d3ae };
  }
  if (open) return { opacity: 0.62, slots: 7, filled: 3, size: 1.45, hollow: true, color: 0xc5d0cc };
  if (proposal.status === "Idea") return { opacity: 0.64, slots: 7, filled: 3, size: 1.5, hollow: false, color: 0xc49658 };
  if (proposal.status === "Draft") return { opacity: 0.66, slots: 7, filled: 4, size: 1.5, hollow: false, color: 0xd7b27a };
  if (proposal.status === "Review") return { opacity: 0.64, slots: 7, filled: 5, size: 1.48, hollow: false, color: 0xdccba4 };
  return { opacity: 0.62, slots: 7, filled: 5, size: 1.46, hollow: false, color: 0xdccba4 };
}

export function layoutProposals(proposals) {
  const dated = [...proposals].sort((a, b) => String(a.created).localeCompare(String(b.created)) || a.id.localeCompare(b.id));
  const t0 = Date.parse(dated[0]?.created || "2022-10-18");
  const t1 = Date.parse(dated[dated.length - 1]?.created || "2026-12-23");
  const span = Math.max(1, t1 - t0);
  const crowd = Math.max(1, dated.length / 180);
  const reach = 27.5 + Math.min(12, (crowd - 1) * 7);
  const laid = dated.map((proposal, index) => {
    const when = Date.parse(proposal.created || dated[0].created);
    const age = Number.isFinite(when) ? (when - t0) / span : index / Math.max(1, dated.length - 1);
    const arm = proposal.origin === "open-pr" ? 2 : index % 2;
    const spin = age * Math.PI * 4.4 + arm * Math.PI + (hash(`${proposal.id}spin`) - 0.5) * 0.08 * crowd;
    const radius = proposal.origin === "open-pr"
      ? 37.2 + Math.min(8, (crowd - 1) * 3) + hash(proposal.id) * 1.6
      : 4.6 + age * reach + (hash(proposal.id) - 0.5) * (0.7 + crowd * 0.15);
    const y = (proposal.type === "Meta" ? 2.2 : 0) + (hash(`${proposal.id}y`) - 0.5) * (proposal.origin === "open-pr" ? 1.4 : 0.5);
    return {
      proposal,
      index,
      birth: typeof proposal.birth === "number" ? proposal.birth : age,
      position: new THREE.Vector3(Math.cos(spin) * radius, y, Math.sin(spin) * radius),
    };
  });
  const minDist = dated.length > 240 ? 0.85 : 0.62;
  for (let pass = 0; pass < 10; pass += 1) {
    for (let i = 0; i < laid.length; i += 1) {
      for (let j = i + 1; j < laid.length; j += 1) {
        const a = laid[i].position;
        const b = laid[j].position;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= minDist || dist < 1e-6) continue;
        const push = (minDist - dist) * 0.5;
        const nx = dx / dist;
        const nz = dz / dist;
        a.x -= nx * push;
        a.z -= nz * push;
        b.x += nx * push;
        b.z += nz * push;
      }
    }
  }
  // Two open pull requests from the same days can land almost on the same spot of the outer ring,
  // so their diamond outlines sit on each other. Lift or lower such a pair apart, keeping each
  // one's place on the ring, until the outlines no longer touch from any viewing angle.
  const openItems = laid.filter((item) => item.proposal.origin === "open-pr");
  const minOpen = 7.5;
  const clearOfOthers = (item, y) => laid.every((other) => {
    if (other === item) return true;
    const dx = other.position.x - item.position.x;
    const dz = other.position.z - item.position.z;
    const dy = other.position.y - y;
    return Math.hypot(dx, dy, dz) >= 0.62;
  });
  for (let pass = 0; pass < 20; pass += 1) {
    let moved = false;
    for (let i = 0; i < openItems.length; i += 1) {
      for (let j = i + 1; j < openItems.length; j += 1) {
        const a = openItems[i];
        const b = openItems[j];
        const dist = a.position.distanceTo(b.position);
        if (dist >= minOpen) continue;
        const step = (minOpen - dist) / 2 + 0.05;
        const dir = b.position.y >= a.position.y ? 1 : -1;
        const ay = a.position.y - dir * step;
        const by = b.position.y + dir * step;
        if (clearOfOthers(a, ay) && clearOfOthers(b, by)) {
          a.position.y = ay;
          b.position.y = by;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  return laid;
}

const starVertex = `
attribute vec3 iPos;
attribute vec3 iColor;
attribute float iSize;
attribute float iBirth;
attribute float iFlags;
attribute float iStatus;
attribute float iPulse;
uniform float uTime;
uniform float uReveal;
uniform float uPull;
uniform float uIgnite;
uniform float uScale;
uniform float uDark;
uniform float uFocusOn;
uniform vec3 uHole;
uniform vec3 uFocus;
varying vec3 vColor;
varying float vFlags;
varying float vStatus;
varying float vVisible;
varying float vIgnite;
varying float vFocus;
varying float vDark;
varying float vPulse;
void main() {
  float born = smoothstep(iBirth - 0.01, iBirth + 0.012, uReveal);
  vVisible = born;
  vColor = iColor;
  vFlags = iFlags;
  vStatus = iStatus;
  vDark = uDark;
  vPulse = iPulse;
  float quantum = step(1.5, mod(iFlags, 4.0));
  vIgnite = quantum * uIgnite;
  vFocus = uFocusOn * (1.0 - smoothstep(0.2, 1.4, distance(iPos, uFocus)));
  vec3 pos = iPos;
  vec3 toHole = uHole - pos;
  float dist = length(toHole);
  float pull = uPull * (6.4 / (0.7 + dist * 0.03));
  pull = min(pull, max(0.0, dist - 3.4));
  pos += normalize(toHole + vec3(0.0001)) * pull;
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  float pulse = 1.0;
  if (iStatus > 4.5 && iStatus < 5.5) pulse = 0.97 + 0.03 * sin(uTime * 0.55 + iBirth * 9.0);
  if (iPulse > 0.5) pulse *= 1.72 + 0.48 * sin(uTime * 3.1 + iBirth * 7.0);
  float age = uReveal - iBirth;
  float flash = smoothstep(-0.004, 0.01, age) * (1.0 - smoothstep(0.02, 0.12, age));
  float grow = 1.0 + vIgnite * 1.15 + vFocus * 1.5 + flash * 1.2;
  float cap = iPulse > 0.5 ? 82.0 : 78.0;
  gl_PointSize = min(cap, iSize * pulse * grow * born * uScale * (240.0 / max(0.8, -mv.z)));
  gl_Position = projectionMatrix * mv;
}
`;

const starFragment = `
varying vec3 vColor;
varying float vFlags;
varying float vStatus;
varying float vVisible;
varying float vIgnite;
varying float vFocus;
varying float vDark;
varying float vPulse;
uniform float uTime;
void main() {
  if (vVisible < 0.02) discard;
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r = length(uv);
  if (r > 1.0) discard;
  float open = step(0.5, mod(vFlags, 2.0));
  float quantum = step(1.5, mod(vFlags, 4.0));
  float core = exp(-r * r * 16.0);
  float halo = exp(-r * r * 3.4) * 0.34;
  float spike = 0.0;
  if (vStatus > 4.5 && vStatus < 5.5) {
    float ax = exp(-abs(uv.x) * 16.0) * exp(-abs(uv.y) * 2.2);
    float ay = exp(-abs(uv.y) * 16.0) * exp(-abs(uv.x) * 2.2);
    spike = (ax + ay) * 0.85;
  }
  if (vStatus > 1.5 && vStatus < 2.5) {
    float ax = exp(-abs(uv.x) * 22.0) * exp(-abs(uv.y) * 3.2);
    spike = ax * 0.32;
  }
  float diamond = abs(uv.x) + abs(uv.y);
  float ring = smoothstep(0.08, 0.0, abs(diamond - 0.56));
  float alpha = open > 0.5 ? ring * 0.98 : (core + halo + spike);
  if (quantum > 0.5) {
    float tick = smoothstep(0.06, 0.0, abs(r - 0.72));
    alpha += tick * (0.4 + vIgnite * 0.8 + vFocus);
  }
  if (vFocus > 0.02) alpha += exp(-r * r * 1.6) * vFocus * 1.35;
  if (vPulse > 0.5) {
    float beat = 0.55 + 0.45 * sin(uTime * 3.1);
    float pulseRing = smoothstep(0.14, 0.0, abs(r - (0.6 + beat * 0.18)));
    alpha += exp(-r * r * 1.2) * 0.7;
    alpha += pulseRing * (0.85 + beat * 0.3);
  }
  if (vIgnite > 0.02) alpha += exp(-r * r * 1.1) * vIgnite * 0.85;
  if (vStatus > 7.5) alpha *= 0.78;
  if (quantum < 0.5) alpha *= mix(1.0, 0.62, vDark);
  else alpha *= mix(1.0, 0.95, vDark);
  vec3 color = vColor * (1.05 + core * 1.15 + vIgnite * 1.1 + vFocus * 1.2);
  if (open > 0.5) color = vColor * 1.15;
  if (vFocus > 0.02) color = mix(color, vec3(1.0, 0.95, 0.82), 0.45 * vFocus);
  if (vPulse > 0.5) color = mix(color, vec3(1.0, 0.86, 0.38), 0.92);
  gl_FragColor = vec4(color, min(1.0, alpha * vVisible));
}
`;

const skyVertex = `
varying vec3 vPos;
void main() {
  vPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const skyFragment = `
varying vec3 vPos;
uniform float uDark;
float hash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}
void main() {
  vec3 dir = normalize(vPos);
  float n = noise(dir * 3.4);
  float n2 = noise(dir * 7.5 + 8.0);
  float band = exp(-pow(dir.y * 1.7, 2.0));
  vec3 nebula = vec3(0.045, 0.07, 0.11) * n + vec3(0.12, 0.06, 0.035) * n2 * band;
  vec3 base = vec3(0.018, 0.022, 0.034);
  vec3 color = base + nebula * (0.55 + 0.45 * band);
  color *= mix(1.0, 0.55, uDark);
  gl_FragColor = vec4(color, 1.0);
}
`;

const lensVertex = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const lensFragment = `
uniform sampler2D tScene;
uniform vec2 uHole;
uniform float uStrength;
uniform float uAspect;
varying vec2 vUv;
void main() {
  vec2 uv = vUv;
  vec2 delta = uv - uHole;
  float ax = max(uAspect, 0.62);
  delta.x *= ax;
  float r = length(delta);
  vec2 dir = normalize(delta + 1e-5);
  vec2 tang = vec2(-dir.y, dir.x);
  float fall = smoothstep(0.62, 0.04, r);
  float deflect = min(r * 0.42, uStrength * 0.085 * fall / (r + 0.06));
  float swirl = uStrength * 0.028 * fall / (r + 0.08);
  vec2 sampleUv = uv + vec2(dir.x / ax, dir.y) * deflect;
  sampleUv += vec2(tang.x / ax, tang.y) * swirl;
  float inside = step(0.0, sampleUv.x) * step(sampleUv.x, 1.0) * step(0.0, sampleUv.y) * step(sampleUv.y, 1.0);
  vec3 warped = texture2D(tScene, clamp(sampleUv, 0.001, 0.999)).rgb;
  vec3 plain = texture2D(tScene, uv).rgb;
  vec3 color = mix(plain, warped, inside);
  float ring = smoothstep(0.02, 0.0, abs(r - 0.055 - uStrength * 0.012)) * uStrength;
  color += vec3(1.0, 0.86, 0.62) * ring * 1.15;
  float core = smoothstep(0.046, 0.016, r) * uStrength;
  color = mix(color, vec3(0.01, 0.008, 0.012), core);
  gl_FragColor = vec4(color, 1.0);
}
`;

const diskVertex = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const accretionFragment = `
varying vec2 vUv;
uniform float uTime;
uniform float uStrength;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float band = smoothstep(0.98, 0.72, r) * smoothstep(0.28, 0.46, r);
  float turb = 0.5 + 0.5 * sin(ang * 7.0 - uTime * 1.8 + r * 18.0);
  turb *= 0.65 + 0.35 * sin(ang * 3.0 + uTime * 0.7 - r * 9.0);
  float doppler = 0.55 + 0.45 * cos(ang - 0.7);
  vec3 hot = mix(vec3(0.85, 0.32, 0.08), vec3(1.0, 0.92, 0.7), turb * doppler);
  float alpha = band * (0.35 + 0.65 * turb) * uStrength;
  gl_FragColor = vec4(hot * (0.8 + doppler), alpha);
}
`;

const quadVertex = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export class Galaxy {
  constructor(canvas, proposals, options = {}) {
    this.canvas = canvas;
    this.proposals = proposals;
    this.reduced = Boolean(options.reducedMotion);
    this.layout = layoutProposals(proposals);
    this.byId = new Map(this.layout.map((item) => [item.proposal.id, item]));
    this.reveal = 1;
    this.dark = 0;
    this.pull = 0;
    this.lens = 0;
    this.ignite = 0;
    this.filter = null;
    this.selected = null;
    this.quality = 2;
    this.pointer = { x: 0, y: 0, down: false, lx: 0, ly: 0 };
    this.cam = { theta: 0.55, phi: 1.02, radius: 46, targetTheta: 0.55, targetPhi: 1.02, targetRadius: 46 };
    this.home = { theta: 0.55, phi: 0.98, radius: 44 };
    this.look = new THREE.Vector3(0, 0, 0);
    this.lookTarget = new THREE.Vector3(0, 0, 0);
    this.onSelect = options.onSelect || (() => {});
    this.onHover = options.onHover || null;
    this.hoveredId = null;
    this.storm = null;
    this.filmTime = 0;
    this.init();
  }

  init() {
    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
    });
    renderer.setClearColor(0x07080d, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(48, 1, 0.1, 1600);

    const params = new URLSearchParams(location.search);
    this.still = params.get("still") === "1";
    this.film = params.get("film") === "1";
    this.lockQuality = params.get("demo") === "1" || params.get("quality") === "high" || this.film;
    const phone = Math.min(window.innerWidth, window.innerHeight) < 720;
    this.phone = phone;
    if (phone && !this.lockQuality) this.quality = 0;
    if (this.lockQuality) this.quality = phone ? 1 : 2;

    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      side: THREE.BackSide,
      uniforms: { uDark: { value: 0 } },
      depthWrite: false,
    });
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(520, 64, 40), this.skyMat));

    this.buildBackgroundStars();
    this.buildArms();
    this.buildCore();
    this.buildStars();
    this.buildShield();
    this.buildHole();
    this.buildPost();

    this.resize();
    this.bind();
    if (!this.reduced && !this.still && !this.film) this.playIntro();
    else this.finishIntro();
    if (!this.film) this.loop();
    else this.renderFrame(0);
  }

  particleBudget() {
    if (this.quality <= 0) return 7000;
    if (this.quality === 1) return 18000;
    return 42000;
  }

  buildBackgroundStars() {
    const count = this.phone ? 700 : 1600;
    const positions = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const u = hash(`su${i}`);
      const v = hash(`sv${i}`);
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = 340;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      sizes[i] = 1.2 + hash(`ss${i}`) * 2.4;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("iSize", new THREE.BufferAttribute(sizes, 1));
    this.skyStars = new THREE.Points(geometry, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uDark: { value: 0 } },
      vertexShader: `
        attribute float iSize;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = iSize * (180.0 / max(1.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uDark;
        void main() {
          vec2 uv = gl_PointCoord * 2.0 - 1.0;
          float r = length(uv);
          if (r > 1.0) discard;
          float a = exp(-r * r * 4.5) * mix(0.85, 0.4, uDark);
          gl_FragColor = vec4(vec3(0.82, 0.88, 1.0), a);
        }
      `,
    }));
    this.scene.add(this.skyStars);
  }

  buildArms() {
    const count = this.particleBudget();
    this.armCount = count;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const t = hash(`at${i}`);
      const arm = i % 2;
      const radius = 1.4 + Math.pow(t, 0.72) * 33.5;
      const twist = Math.log(radius + 0.8) * 2.15;
      const lane = Math.sin(twist * 2.0 + arm * 1.7);
      const inLane = lane > 0.55 && hash(`lane${i}`) > 0.28;
      const spread = (hash(`sp${i}`) - 0.5) * (1.15 + radius * 0.07) * (inLane ? 0.45 : 1);
      const angle = arm * Math.PI + twist + spread;
      const y = (hash(`ay${i}`) - 0.5) * (0.35 + radius * 0.028);
      positions[i * 3] = Math.cos(angle) * (radius + spread * 0.4);
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(angle) * (radius + spread * 0.4);
      const knot = hash(`kn${i}`) > 0.965;
      let color;
      if (radius < 6) color = [1.0, 0.86, 0.62];
      else if (knot) color = [0.95, 0.55, 0.62];
      else if (radius < 18) color = [0.95, 0.78, 0.52];
      else color = [0.62, 0.74, 0.95];
      const dim = inLane ? 0.28 : 0.72 + hash(`br${i}`) * 0.45;
      colors[i * 3] = color[0] * dim;
      colors[i * 3 + 1] = color[1] * dim;
      colors[i * 3 + 2] = color[2] * dim;
      sizes[i] = (inLane ? 0.9 : 1.35) + hash(`sz${i}`) * (radius < 8 ? 1.6 : 1.15);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("iColor", new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute("iSize", new THREE.BufferAttribute(sizes, 1));
    this.armMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: 1 }, uDark: { value: 0 }, uReveal: { value: 1 } },
      vertexShader: `
        attribute vec3 iColor;
        attribute float iSize;
        uniform float uScale;
        varying vec3 vColor;
        void main() {
          vColor = iColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = iSize * uScale * (82.0 / max(1.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        uniform float uDark;
        uniform float uReveal;
        void main() {
          vec2 uv = gl_PointCoord * 2.0 - 1.0;
          float r = length(uv);
          if (r > 1.0) discard;
          float a = exp(-r * r * 3.2) * mix(1.05, 0.48, uDark) * smoothstep(0.0, 0.08, uReveal);
          gl_FragColor = vec4(vColor, a);
        }
      `,
    });
    this.arms = new THREE.Points(geometry, this.armMat);
    this.scene.add(this.arms);
  }

  buildCore() {
    this.coreMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uDark: { value: 0 } },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uDark;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float glow = exp(-r * r * 3.2);
          float hot = exp(-r * r * 14.0);
          vec3 color = vec3(1.0, 0.84, 0.55) * glow + vec3(1.0, 0.96, 0.88) * hot * 0.85;
          float a = (glow * 0.42 + hot * 0.7) * mix(1.0, 0.7, uDark);
          gl_FragColor = vec4(color, a);
        }
      `,
    });
    this.core = new THREE.Mesh(new THREE.PlaneGeometry(13, 13), this.coreMat);
    this.scene.add(this.core);
    this.coreWide = new THREE.Mesh(new THREE.PlaneGeometry(28, 10), this.coreMat.clone());
    this.coreWide.rotation.x = -Math.PI / 2;
    this.scene.add(this.coreWide);
  }

  buildHole() {
    this.hole = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(2.7, 48, 32),
      new THREE.MeshBasicMaterial({ color: 0x020204 }),
    );
    this.accretionMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uStrength: { value: 0 } },
      vertexShader: diskVertex,
      fragmentShader: accretionFragment,
    });
    const accretion = new THREE.Mesh(new THREE.RingGeometry(3.0, 9.6, 128), this.accretionMat);
    accretion.rotation.x = -Math.PI / 2.15;
    this.photonMat = new THREE.MeshBasicMaterial({
      color: 0xffe2b0,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const photon = new THREE.Mesh(new THREE.RingGeometry(2.75, 3.35, 96), this.photonMat);
    photon.rotation.x = -Math.PI / 2.15;
    this.hole.add(core);
    this.hole.add(accretion);
    this.hole.add(photon);
    this.hole.visible = false;
    this.scene.add(this.hole);

    this.waveMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uOpacity: { value: 0 } },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uOpacity;
        void main() {
          float across = abs(vUv.y - 0.5) * 2.0;
          float core = pow(max(0.0, 1.0 - across), 2.0);
          float a = core * uOpacity;
          if (a < 0.015) discard;
          gl_FragColor = vec4(vec3(1.0, 0.9, 0.68) * (0.8 + core), a);
        }
      `,
    });
    this.wave = new THREE.Mesh(new THREE.RingGeometry(0.97, 1.03, 192), this.waveMat);
    this.shards = new THREE.Group();
    this.shards.visible = false;
    this.scene.add(this.shards);
    this.wave.rotation.x = -Math.PI / 2;
    this.wave.position.y = 0.4;
    this.wave.visible = false;
    this.scene.add(this.wave);

    this.burst = new THREE.Mesh(
      new THREE.PlaneGeometry(7.5, 7.5),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uOpacity: { value: 0 } },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec2 vUv;
          uniform float uOpacity;
          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float r = length(p);
            if (r > 0.98) discard;
            float a = exp(-r * r * 7.5) * uOpacity;
            gl_FragColor = vec4(vec3(1.0, 0.9, 0.68), a);
          }
        `,
      }),
    );
    this.burst.visible = false;
    this.scene.add(this.burst);
  }

  buildPost() {
    const type = THREE.HalfFloatType;
    this.sceneTarget = new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: true });
    this.lensTarget = new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
    this.brightTarget = new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
    this.blurTarget = new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.lensMat = new THREE.ShaderMaterial({
      vertexShader: lensVertex,
      fragmentShader: lensFragment,
      uniforms: {
        tScene: { value: this.sceneTarget.texture },
        uHole: { value: new THREE.Vector2(0.5, 0.5) },
        uStrength: { value: 0 },
        uAspect: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.brightMat = new THREE.ShaderMaterial({
      vertexShader: quadVertex,
      fragmentShader: `
        uniform sampler2D tScene;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tScene, vUv).rgb;
          float l = dot(c, vec3(0.25, 0.55, 0.2));
          float w = smoothstep(0.42, 0.95, l);
          gl_FragColor = vec4(c * w, 1.0);
        }
      `,
      uniforms: { tScene: { value: null } },
      depthTest: false,
      depthWrite: false,
    });
    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: quadVertex,
      fragmentShader: `
        uniform sampler2D tScene;
        uniform vec2 uDir;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tScene, vUv).rgb * 0.227;
          c += texture2D(tScene, vUv + uDir * 1.384).rgb * 0.316;
          c += texture2D(tScene, vUv - uDir * 1.384).rgb * 0.316;
          c += texture2D(tScene, vUv + uDir * 3.230).rgb * 0.070;
          c += texture2D(tScene, vUv - uDir * 3.230).rgb * 0.070;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
      uniforms: { tScene: { value: null }, uDir: { value: new THREE.Vector2(1, 0) } },
      depthTest: false,
      depthWrite: false,
    });
    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: quadVertex,
      fragmentShader: `
        uniform sampler2D tScene;
        uniform sampler2D tBloom;
        uniform float uBloom;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tScene, vUv).rgb;
          vec3 b = texture2D(tBloom, vUv).rgb;
          gl_FragColor = vec4(c + b * uBloom, 1.0);
        }
      `,
      uniforms: {
        tScene: { value: null },
        tBloom: { value: null },
        uBloom: { value: 0.85 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMat);
    this.quadScene.add(this.quad);
  }

  buildStars() {
    const count = this.layout.length;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const births = new Float32Array(count);
    const flags = new Float32Array(count);
    const statuses = new Float32Array(count);
    const pulses = new Float32Array(count);
    this.layout.forEach((item, i) => {
      positions.set([item.position.x, item.position.y, item.position.z], i * 3);
      const open = item.proposal.origin === "open-pr";
      const color = open ? OPEN_COLOR : STATUS_COLOR[item.proposal.status] || STATUS_COLOR.Draft;
      colors.set([color.r, color.g, color.b], i * 3);
      const status = item.proposal.status;
      sizes[i] = open ? 11.5 : status === "Activated" ? 8.2 : status === "Withdrawn" || status === "Stagnant" ? 5.2 : status === "Idea" ? 6.6 : 7.2;
      if (item.proposal.quantum) sizes[i] += 4.2;
      sizes[i] *= Math.min(1, 220 / Math.max(1, count));
      births[i] = item.birth;
      let flag = 0;
      if (open) flag += 1;
      if (item.proposal.quantum) flag += 2;
      flags[i] = flag;
      statuses[i] = open ? 9 : (STATUS_INDEX[status] ?? 1);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("iPos", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("iColor", new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute("iSize", new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute("iBirth", new THREE.BufferAttribute(births, 1));
    geometry.setAttribute("iFlags", new THREE.BufferAttribute(flags, 1));
    geometry.setAttribute("iStatus", new THREE.BufferAttribute(statuses, 1));
    geometry.setAttribute("iPulse", new THREE.BufferAttribute(pulses, 1));
    this.starMat = new THREE.ShaderMaterial({
      vertexShader: starVertex,
      fragmentShader: starFragment,
      uniforms: {
        uTime: { value: 0 },
        uReveal: { value: 1 },
        uPull: { value: 0 },
        uIgnite: { value: 0 },
        uScale: { value: 1 },
        uDark: { value: 0 },
        uFocusOn: { value: 0 },
        uHole: { value: new THREE.Vector3(0, 0, 0) },
        uFocus: { value: new THREE.Vector3(0, 0, 0) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.stars = new THREE.Points(geometry, this.starMat);
    this.scene.add(this.stars);
  }

  buildShield() {
    this.shield = new THREE.Group();
    this.shield.visible = false;
    this.scene.add(this.shield);
  }

  clearShield() {
    while (this.shield.children.length) {
      const child = this.shield.children.pop();
      child.geometry?.dispose();
      child.material?.dispose();
    }
  }

  hexMaterial(style) {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(style.color) },
        uOpacity: { value: style.opacity },
        uHollow: { value: style.hollow ? 1 : 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uColor;
        uniform float uOpacity;
        uniform float uHollow;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float hex = max(abs(p.x) * 0.866 + abs(p.y) * 0.5, abs(p.y));
          float fill = smoothstep(0.98, 0.72, hex);
          float edge = smoothstep(0.98, 0.86, hex) * smoothstep(0.62, 0.8, hex);
          float body = mix(fill * 0.42, edge, max(uHollow, 0.35));
          float a = body * uOpacity;
          if (a < 0.02) discard;
          gl_FragColor = vec4(uColor * (0.72 + edge * 0.85), a);
        }
      `,
    });
  }

  addHex(angle, radius, size, style) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.hexMaterial(style));
    mesh.position.set(Math.cos(angle) * radius, 0.45, Math.sin(angle) * radius);
    mesh.userData.hex = true;
    mesh.lookAt(this.camera.position);
    this.shield.add(mesh);
  }

  addArc(angle, radius, span, style) {
    const segments = 18;
    const positions = [];
    const uvs = [];
    const indices = [];
    const inner = radius - 0.55;
    const outer = radius + 0.55;
    for (let i = 0; i <= segments; i += 1) {
      const t = i / segments;
      const a = angle - span * 0.5 + span * t;
      const c = Math.cos(a);
      const s = Math.sin(a);
      positions.push(c * inner, 0.35, s * inner, c * outer, 0.35, s * outer);
      uvs.push(t, 0, t, 1);
      if (i < segments) {
        const b = i * 2;
        indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    const material = new THREE.MeshBasicMaterial({
      color: style.color,
      transparent: true,
      opacity: style.hollow ? 0.16 : Math.min(0.3, style.opacity * 0.34),
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.shield.add(new THREE.Mesh(geometry, material));
  }

  addSpoke(from, to, style) {
    const dir = new THREE.Vector3().subVectors(to, from);
    const length = dir.length();
    if (length < 0.2) return;
    const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize().multiplyScalar(0.16);
    const positions = [
      from.x - side.x, from.y, from.z - side.z,
      from.x + side.x, from.y, from.z + side.z,
      to.x - side.x, to.y, to.z - side.z,
      to.x + side.x, to.y, to.z + side.z,
    ];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 0, 1, 1], 2));
    geometry.setIndex([0, 1, 2, 1, 3, 2]);
    const material = new THREE.MeshBasicMaterial({
      color: style.color,
      transparent: true,
      opacity: Math.min(0.85, style.opacity * 0.7),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.shield.add(new THREE.Mesh(geometry, material));
  }

  setShield(members) {
    this.shieldMembers = members;
    this.shieldPull = this.pull;
    this.clearShield();
    const radius = 16.4;
    members.forEach((id, index) => {
      const item = this.byId.get(id);
      if (!item) return;
      const style = this.shieldStyle(item.proposal);
      const angle = -Math.PI / 2 + (index / Math.max(1, members.length)) * Math.PI * 2;
      const slots = style.slots;
      const span = 1.28;
      const filledSpan = span * (style.filled / slots);
      this.addArc(angle, radius, Math.max(0.35, filledSpan), style);
      for (let p = 0; p < slots; p += 1) {
        if (p >= style.filled) continue;
        const t = slots === 1 ? 0.5 : p / (slots - 1);
        const a = angle - span * 0.5 + span * t;
        this.addHex(a, radius, style.size, style);
      }
    });
  }

  nudgeCamera(dTheta, dPhi, dRadius = 0) {
    this.cam.targetTheta += dTheta;
    this.cam.targetPhi = Math.min(1.42, Math.max(0.38, this.cam.targetPhi + dPhi));
    if (dRadius) {
      this.cam.targetRadius = Math.min(170, Math.max(14, this.cam.targetRadius + dRadius));
    }
  }

  bind() {
    const el = this.canvas;
    const active = new Map();
    let pinchDist = 0;

    const twoFingerDist = () => {
      if (active.size < 2) return 0;
      const [a, b] = active.values();
      return Math.hypot(a.x - b.x, a.y - b.y);
    };

    el.addEventListener("pointerdown", (event) => {
      active.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (active.size === 1) {
        this.pointer.down = true;
        this.pointer.lx = event.clientX;
        this.pointer.ly = event.clientY;
        this.pointer.moved = false;
        // Touch: remember where every visible star is when the finger lands, so the pick matches what the person saw.
        this.pointer.touch = event.pointerType === "touch";
        this.pointer.sx = event.clientX;
        this.pointer.sy = event.clientY;
        this.pointer.seen = this.pointer.touch ? this.starScreenPositions() : null;
      } else {
        this.pointer.moved = true;
        this.pointer.seen = null;
        pinchDist = twoFingerDist();
      }
      try {
        el.setPointerCapture(event.pointerId);
      } catch {
        // Ignore browsers or synthetic events that disallow capturing this pointer id.
      }
    });
    const clearHover = () => {
      if (this.hoveredId !== null) {
        this.hoveredId = null;
        this.onHover?.(null);
      }
      if (!this.pointer.down) el.style.cursor = "grab";
    };
    el.style.cursor = "grab";
    el.addEventListener("pointerleave", clearHover);
    el.addEventListener("pointermove", (event) => {
      if (!active.has(event.pointerId)) {
        if (event.pointerType === "mouse" && !this.pointer.down && !this.storm && !this.film) {
          this.hoverPick(event.clientX, event.clientY);
        }
        return;
      }
      clearHover();
      el.style.cursor = "grabbing";
      active.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (active.size >= 2) {
        const nextDist = twoFingerDist();
        if (pinchDist > 0 && nextDist > 0) {
          const delta = pinchDist - nextDist;
          this.cam.targetRadius = Math.min(170, Math.max(14, this.cam.targetRadius + delta * 0.25));
        }
        pinchDist = nextDist;
        return;
      }
      if (!this.pointer.down) return;
      const dx = event.clientX - this.pointer.lx;
      const dy = event.clientY - this.pointer.ly;
      if (Math.hypot(dx, dy) > 3) this.pointer.moved = true;
      this.cam.targetTheta -= dx * 0.005;
      this.cam.targetPhi = Math.min(1.42, Math.max(0.38, this.cam.targetPhi + dy * 0.004));
      this.pointer.lx = event.clientX;
      this.pointer.ly = event.clientY;
    });
    el.addEventListener("pointerup", (event) => {
      active.delete(event.pointerId);
      pinchDist = twoFingerDist();
      try {
        if (el.hasPointerCapture?.(event.pointerId)) el.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore already-released capture.
      }
      if (active.size === 1) {
        const [rem] = active.values();
        this.pointer.lx = rem.x;
        this.pointer.ly = rem.y;
        this.pointer.moved = true;
        return;
      }
      this.pointer.down = false;
      el.style.cursor = "grab";
      if (!this.pointer.moved) {
        if (this.pointer.touch && this.pointer.seen) this.pickTouch(this.pointer.sx, this.pointer.sy, this.pointer.seen);
        else this.pick(event.clientX, event.clientY);
      }
      this.pointer.seen = null;
    });
    // A cancelled touch (the browser takes over the gesture) or a lost capture ends the drag without picking a star,
    // so the map does not keep turning when the pointer moves again.
    const dropDrag = (event) => {
      if (event?.pointerId != null) active.delete(event.pointerId);
      else active.clear();
      pinchDist = twoFingerDist();
      if (active.size === 0) {
        this.pointer.down = false;
        clearHover();
      }
      this.pointer.moved = true;
      this.pointer.seen = null;
    };
    el.addEventListener("pointercancel", dropDrag);
    el.addEventListener("lostpointercapture", dropDrag);
    // Leaving the window while the mouse is held down ends the drag too.
    window.addEventListener("blur", () => dropDrag());
    el.addEventListener("wheel", (event) => {
      event.preventDefault();
      clearHover();
      this.cam.targetRadius = Math.min(170, Math.max(14, this.cam.targetRadius + event.deltaY * 0.035));
    }, { passive: false });
    window.addEventListener("resize", () => this.resize());
  }

  pulledPosition(item) {
    const pos = item.position.clone();
    if (this.pull <= 0) return pos;
    const toHole = new THREE.Vector3(0, 0, 0).sub(pos);
    const dist = toHole.length();
    const amount = Math.min(this.pull * (6.4 / (0.7 + dist * 0.03)), Math.max(0, dist - 3.4));
    pos.add(toHole.normalize().multiplyScalar(amount));
    return pos;
  }

  shieldStyle(proposal) {
    const open = proposal.origin === "open-pr";
    return shieldStyle(proposal);
  }

  hoverPick(clientX, clientY) {
    if (!this.onHover) return;
    const rect = this.canvas.getBoundingClientRect();
    let best = null;
    let bestDist = 20;
    let bestX = 0;
    let bestY = 0;
    for (const item of this.layout) {
      if (item.birth > this.reveal + 0.001) continue;
      if (this.filter && !this.filter(item.proposal)) continue;
      const v = this.pulledPosition(item).project(this.camera);
      if (v.z >= 1) continue;
      const sx = rect.left + (v.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
      const d = Math.hypot(sx - clientX, sy - clientY);
      if (d < bestDist) {
        bestDist = d;
        best = item;
        bestX = sx;
        bestY = sy;
      }
    }
    if (!best) {
      if (this.hoveredId !== null) {
        this.hoveredId = null;
        this.onHover(null);
      }
      this.canvas.style.cursor = "grab";
      return;
    }
    this.canvas.style.cursor = "pointer";
    this.hoveredId = best.proposal.id;
    this.onHover({ proposal: best.proposal, x: bestX, y: bestY, clientX, clientY });
  }

  pick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((clientY - rect.top) / rect.height) * 2 + 1;
    let best = null;
    let bestDist = 0.045;
    for (const item of this.layout) {
      if (item.birth > this.reveal + 0.001) continue;
      if (this.filter && !this.filter(item.proposal)) continue;
      const v = this.pulledPosition(item).project(this.camera);
      const d = Math.hypot(v.x - x, v.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = item;
      }
    }
    if (best) {
      this.pickFromMap = true;
      this.onSelect(best.proposal.id);
      this.pickFromMap = false;
    }
  }

  /** Screen positions (CSS pixels) of the stars that can be picked right now. */
  starScreenPositions() {
    const rect = this.canvas.getBoundingClientRect();
    const out = [];
    for (const item of this.layout) {
      if (item.birth > this.reveal + 0.001) continue;
      if (this.filter && !this.filter(item.proposal)) continue;
      const v = this.pulledPosition(item).project(this.camera);
      if (v.z >= 1) continue;
      out.push({
        id: item.proposal.id,
        x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
        y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
      });
    }
    return out;
  }

  /**
   * Touch pick: a finger-sized radius (22 px) around the point where the finger landed, using the star positions
   * from that moment. The closest star opens first. A second tap on the same spot opens the next closest star,
   * so stars drawn almost on top of each other can both be reached.
   */
  pickTouch(clientX, clientY, seen) {
    const hits = seen
      .map((s) => ({ id: s.id, d: Math.hypot(s.x - clientX, s.y - clientY) }))
      .filter((s) => s.d <= 22)
      .sort((a, b) => a.d - b.d);
    if (!hits.length) return;
    let index = 0;
    const last = this.touchTap;
    if (last && Math.hypot(clientX - last.x, clientY - last.y) <= 12) {
      const prev = hits.findIndex((s) => s.id === last.id);
      if (prev >= 0) index = (prev + 1) % hits.length;
    }
    const chosen = hits[index];
    this.touchTap = { x: clientX, y: clientY, id: chosen.id };
    this.pickFromMap = true;
    this.onSelect(chosen.id);
    this.pickFromMap = false;
  }

  project(id) {
    const item = this.byId.get(id);
    if (!item) return null;
    return this.projectPoint(this.pulledPosition(item));
  }

  projectOrigin() {
    return this.projectPoint(new THREE.Vector3(0, 0, 0));
  }

  projectPoint(position) {
    const v = position.clone().project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
      visible: v.z < 1 && v.x > -0.92 && v.x < 0.92 && v.y > -0.78 && v.y < 0.92,
    };
  }

  /** Home camera distance before any fit to the free area. */
  baseHomeRadius() {
    const portrait = this.camera.aspect < 0.85;
    return Math.min(160, Math.max(32, this.fitRadius(portrait ? 36 : 34)));
  }

  homeLookY() {
    return this.camera.aspect < 0.85 ? -3.6 : -3.1;
  }

  /** True while the map rests at its home view: no card, constellation, storm or film is driving the camera. */
  atHome() {
    return !this.selected && !this.constellationIds && !this.storm && !this.film && !this.intro;
  }

  applyViewShift() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const sx = this.viewShiftX || 0;
    const sy = this.viewShiftY || 0;
    this.viewW = w;
    this.viewH = h;
    if (!sx && !sy) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, -sx, -sy, w, h);
    this.camera.updateProjectionMatrix();
  }

  /**
   * Screen box (CSS pixels) of every proposal star, including its glow or diamond outline,
   * taken over a full turn of the camera around the galaxy at the home tilt.
   */
  homeBoundsOverTurn(radius, samples = 24) {
    const cam = this.camera;
    const saved = { pos: cam.position.clone(), quat: cam.quaternion.clone(), look: this.look.clone() };
    const w = window.innerWidth;
    const h = window.innerHeight;
    const rect = this.canvas.getBoundingClientRect();
    const ratio = this.renderer.getPixelRatio();
    const uScale = this.starMat.uniforms.uScale.value;
    const sizes = this.stars.geometry.getAttribute("iSize");
    const pulses = this.stars.geometry.getAttribute("iPulse");
    const phi = this.home.phi;
    const look = new THREE.Vector3(0, this.homeLookY(), 0);
    const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    const v = new THREE.Vector3();
    for (let k = 0; k < samples; k += 1) {
      const theta = (k / samples) * Math.PI * 2;
      cam.position.set(radius * Math.sin(phi) * Math.sin(theta), radius * Math.cos(phi), radius * Math.sin(phi) * Math.cos(theta));
      cam.lookAt(look);
      cam.updateMatrixWorld();
      cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
      this.layout.forEach((item, i) => {
        v.copy(item.position).applyMatrix4(cam.matrixWorldInverse);
        const depth = Math.max(0.8, -v.z);
        v.copy(item.position).project(cam);
        if (v.z >= 1) return;
        const pulse = pulses.getX(i) > 0.5 ? 2.2 : 1;
        const pointPx = Math.min(82, sizes.getX(i) * pulse * uScale * (240 / depth)) / ratio;
        // The glow of a star fades out well inside its point sprite; a diamond outline reaches about 0.64 of it.
        const glow = pointPx * (item.proposal.origin === "open-pr" ? 0.42 : 0.5) + 4;
        const x = rect.left + (v.x * 0.5 + 0.5) * rect.width;
        const y = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
        box.minX = Math.min(box.minX, x - glow);
        box.maxX = Math.max(box.maxX, x + glow);
        box.minY = Math.min(box.minY, y - glow);
        box.maxY = Math.max(box.maxY, y + glow);
      });
    }
    cam.position.copy(saved.pos);
    cam.quaternion.copy(saved.quat);
    this.look.copy(saved.look);
    cam.updateMatrixWorld();
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    return box;
  }

  /**
   * Fits the resting galaxy, glow and open pull request diamonds included, inside the free area
   * (CSS pixels) at every turn angle, as large as that area allows, and centres it there.
   * Pass null to go back to the plain home view (clean view, storm, film).
   */
  fitHome(area) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (!area) {
      const had = this.fittedHomeRadius != null;
      this.fittedHomeRadius = null;
      this.fitArea = null;
      if (this.viewShiftX || this.viewShiftY) { this.viewShiftX = 0; this.viewShiftY = 0; this.applyViewShift(); }
      if (had && this.atHome()) {
        this.cam.targetRadius = this.homeRadius();
        if (this.still) this.cam.radius = this.cam.targetRadius;
      }
      return;
    }
    const key = [area.top, area.bottom, area.left, area.right, w, h].map((n) => Math.round(n * 2) / 2).join(",");
    if (key === this.fitArea && this.viewW === w && this.viewH === h) return;
    this.fitArea = key;
    const margin = 8;
    const top = area.top + margin;
    const bottom = area.bottom - margin;
    const left = area.left + margin;
    const right = area.right - margin;
    if (bottom - top < 60 || right - left < 60) return;
    const prevFitted = this.fittedHomeRadius;
    const wasHome = this.atHome() && (prevFitted == null || Math.abs(this.cam.targetRadius - prevFitted) < 0.01);
    // Start from no shift so the measured box is in unshifted screen coordinates.
    this.viewShiftX = 0;
    this.viewShiftY = 0;
    this.applyViewShift();
    let radius = this.baseHomeRadius();
    let box = this.homeBoundsOverTurn(radius);
    for (let pass = 0; pass < 6; pass += 1) {
      const need = Math.max((box.maxY - box.minY) / (bottom - top), (box.maxX - box.minX) / (right - left));
      if (need <= 1.002 && need >= 0.97) break;
      radius = Math.min(170, Math.max(14, radius * need));
      box = this.homeBoundsOverTurn(radius);
      if (radius >= 170 && need > 1) break;
    }
    let sx = (left + right) / 2 - (box.minX + box.maxX) / 2;
    let sy = (top + bottom) / 2 - (box.minY + box.maxY) / 2;
    // Keep the shift small enough that the picture still covers the whole canvas.
    sx = Math.max(-w * 0.45, Math.min(w * 0.45, sx));
    sy = Math.max(-h * 0.45, Math.min(h * 0.45, sy));
    this.viewShiftX = sx;
    this.viewShiftY = sy;
    this.applyViewShift();
    this.fittedHomeRadius = radius;
    if (wasHome) {
      this.cam.targetRadius = radius;
      if (this.still) this.cam.radius = radius;
    }
  }

  /**
   * Moves the picture so the galaxy centre lands on screenY (in CSS pixels), or back to the middle when screenY is null.
   * The projection changes with it, so picking and labels follow the moved stars.
   */
  setViewCenter(screenY) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const next = screenY == null ? null : Math.round(screenY);
    if (next === this.viewCenter && w === this.viewW && h === this.viewH) return;
    this.viewCenter = next;
    this.viewW = w;
    this.viewH = h;
    if (next == null) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, 0, h / 2 - next, w, h);
    this.camera.updateProjectionMatrix();
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, this.lowPower ? 0.85 : this.quality === 0 ? 1 : this.quality === 1 ? 1.25 : 1.5);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    if (this.camera.aspect < 0.72) this.camera.fov = 68;
    else if (this.camera.aspect < 1.05) this.camera.fov = 56;
    else this.camera.fov = 48;
    this.camera.updateProjectionMatrix();
    const scale = Math.min(1.2, Math.max(0.62, Math.min(w, h) / 820));
    this.starMat.uniforms.uScale.value = scale;
    this.armMat.uniforms.uScale.value = scale;
    const bw = Math.max(1, Math.floor(w * ratio));
    const bh = Math.max(1, Math.floor(h * ratio));
    this.sceneTarget.setSize(bw, bh);
    this.lensTarget.setSize(bw, bh);
    this.brightTarget.setSize(Math.max(1, Math.floor(bw / 2)), Math.max(1, Math.floor(bh / 2)));
    this.blurTarget.setSize(Math.max(1, Math.floor(bw / 2)), Math.max(1, Math.floor(bh / 2)));
    this.lensMat.uniforms.uAspect.value = w / Math.max(1, h);
  }

  fitRadius(world) {
    const vHalf = THREE.MathUtils.degToRad(this.camera.fov) * 0.5;
    const hHalf = Math.atan(Math.tan(vHalf) * Math.max(0.2, this.camera.aspect));
    const fit = Math.max(0.12, Math.min(vHalf, hHalf));
    return (world / Math.tan(fit)) * 1.02;
  }

  homeRadius() {
    return this.fittedHomeRadius ?? this.baseHomeRadius();
  }

  stormDistance(kind) {
    const portrait = this.camera.aspect < 0.85;
    if (kind === "hole") return this.fitRadius(portrait ? 14.6 : 15.2);
    if (kind === "ignite") return this.homeRadius() * (portrait ? 0.48 : 0.72);
    if (kind === "shield") return this.fitRadius(portrait ? 16.2 : 16.8);
    return this.homeRadius();
  }

  filmHomeRadius() {
    const portrait = this.camera.aspect < 0.85;
    const vHalf = THREE.MathUtils.degToRad(this.camera.fov) * 0.5;
    const hHalf = Math.atan(Math.tan(vHalf) * Math.max(0.2, this.camera.aspect));
    const world = portrait ? 36.5 : 34.5;
    return (world / Math.tan(hHalf)) * (portrait ? 0.42 : 0.66);
  }

  filmClusterPose(ids) {
    const focus = this.byId.get(ids?.[0])?.position;
    if (!focus) return null;
    const portrait = this.camera.aspect < 0.85;
    const home = this.filmHomeRadius();
    const pull = portrait ? 0.94 : 0.9;
    return {
      x: focus.x * pull,
      y: focus.y - (portrait ? 2.4 : 1.8),
      z: focus.z * pull,
      radius: home * (portrait ? 0.74 : 0.82),
      face: Math.atan2(focus.x, focus.z),
      starX: focus.x,
      starY: focus.y,
      starZ: focus.z,
    };
  }

  highlightStar(id) {
    const item = this.byId.get(id);
    if (!item) {
      if (this.marker) {
        this.marker.visible = false;
        this.marker.scale.setScalar(1);
      }
      return;
    }
    this.placeMarker(item.position);
    if (this.marker) this.marker.scale.setScalar(this.film ? 2.6 : 1);
  }

  clearHighlight() {
    if (this.marker) {
      this.marker.visible = false;
      this.marker.scale.setScalar(1);
    }
  }

  setFilmPose(pose) {
    this.filmDrive = true;
    this.holdCamera();
    this.cam.theta = pose.theta;
    this.cam.targetTheta = pose.theta;
    this.cam.phi = pose.phi;
    this.cam.targetPhi = pose.phi;
    this.cam.radius = pose.radius;
    this.cam.targetRadius = pose.radius;
    this.look.set(pose.lookX || 0, pose.lookY || 0, pose.lookZ || 0);
    this.lookTarget.copy(this.look);
  }

  playIntro() {
    const home = this.homeRadius();
    this.intro = { started: nowMs(), dur: 3.1 };
    this.cam.radius = home * 1.06;
    this.cam.targetRadius = home * 1.06;
    this.cam.phi = 1.06;
    this.cam.targetPhi = 1.06;
    this.cam.theta = 0.42;
    this.cam.targetTheta = 0.42;
    this.reveal = 1;
    this.starMat.uniforms.uReveal.value = 1;
  }

  holdCamera() {
    this.intro = null;
  }

  finishIntro() {
    this.intro = null;
    this.home.radius = this.homeRadius();
    this.cam.radius = this.home.radius;
    this.cam.targetRadius = this.home.radius;
    this.cam.phi = this.home.phi;
    this.cam.targetPhi = this.home.phi;
    this.cam.theta = this.home.theta;
    this.cam.targetTheta = this.home.theta;
    this.lookTarget.set(0, this.camera.aspect < 0.85 ? -3.6 : -3.1, 0);
    this.look.copy(this.lookTarget);
  }

  setReveal(value) {
    this.reveal = value;
    this.starMat.uniforms.uReveal.value = value;
    this.armMat.uniforms.uReveal.value = Math.max(0.15, value);
  }

  frameBirth(u) {
    this.holdCamera();
    const home = this.homeRadius();
    this.lookTarget.set(0, 0, 0);
    this.cam.targetRadius = home * (0.92 + Math.min(1, Math.max(0, u)) * 0.08);
    this.cam.targetPhi = 1.08 - Math.min(1, Math.max(0, u)) * 0.1;
  }

  setPulse(ids) {
    const wanted = new Set(ids || []);
    const pulses = this.stars.geometry.getAttribute("iPulse");
    this.layout.forEach((item, i) => {
      pulses.setX(i, wanted.has(item.proposal.id) ? 1 : 0);
    });
    pulses.needsUpdate = true;
  }

  clearLinks() {
    if (!this.links) return;
    this.scene.remove(this.links);
    this.links.traverse((child) => {
      child.geometry?.dispose();
      child.material?.dispose();
    });
    this.links = null;
  }

  showLinks(fromId, links, draw = 1) {
    this.clearLinks();
    const from = this.byId.get(fromId);
    if (!from || !links?.length) return;
    const group = new THREE.Group();
    const declared = new THREE.Color("#f3ddb0");
    const mention = new THREE.Color("#8ea0b5");
    links.forEach((link, index) => {
      const target = this.byId.get(link.targetId || link.id);
      if (!target) return;
      const reach = index === links.length - 1 ? Math.min(1, Math.max(0.04, draw)) : 1;
      const end = from.position.clone().lerp(target.position, reach);
      const dir = new THREE.Vector3().subVectors(end, from.position);
      if (dir.length() < 0.15) return;
           const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize().multiplyScalar(0.14);
      const positions = [
        from.position.x - side.x, from.position.y, from.position.z - side.z,
        from.position.x + side.x, from.position.y, from.position.z + side.z,
        end.x - side.x, end.y, end.z - side.z,
        end.x + side.x, end.y, end.z + side.z,
      ];
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geometry.setIndex([0, 1, 2, 1, 3, 2]);
      const color = link.kind === "mention" ? mention : declared;
      const material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      group.add(new THREE.Mesh(geometry, material));
    });
    if (!group.children.length) return;
    this.links = group;
    this.scene.add(this.links);
  }

  setFilter(fn) {
    this.filter = fn;
    const colors = this.stars.geometry.getAttribute("iColor");
    this.layout.forEach((item, i) => {
      const open = item.proposal.origin === "open-pr";
      const color = open ? OPEN_COLOR : STATUS_COLOR[item.proposal.status] || STATUS_COLOR.Draft;
      const on = !fn || fn(item.proposal);
      const dim = on ? 1 : 0.12;
      colors.setXYZ(i, color.r * dim, color.g * dim, color.b * dim);
    });
    colors.needsUpdate = true;
  }

  snapCamera() {
    if (!this.still && !this.film) return;
    this.cam.theta = this.cam.targetTheta;
    this.cam.phi = this.cam.targetPhi;
    this.cam.radius = this.cam.targetRadius;
    this.look.copy(this.lookTarget);
  }

  framePoints(points, pad = 1.38) {
    const center = points.reduce((acc, p) => acc.add(p), new THREE.Vector3()).multiplyScalar(1 / points.length);
    const span = Math.max(8, ...points.map((p) => p.distanceTo(center)));
    const vHalf = THREE.MathUtils.degToRad(this.camera.fov) * 0.5;
    const hHalf = Math.atan(Math.tan(vHalf) * this.camera.aspect);
    const fit = Math.max(0.18, Math.min(vHalf, hHalf));
    const radius = Math.min(160, Math.max(32, (span * pad) / Math.sin(fit)));
    this.lookTarget.copy(center);
    this.cam.targetRadius = radius;
    this.cam.targetTheta = Math.atan2(center.x, center.z) + 0.42;
    this.cam.targetPhi = this.camera.aspect < 0.8 ? 0.82 : 1.02;
    return radius;
  }

  focus(id) {
    const item = this.byId.get(id);
    if (!item) return;
    this.holdCamera();
    this.selected = id;
    const p = item.position;
    // On touch screens, when the star was tapped on the map, the view stays where it is, so stars stay under the finger
    // and a second tap on the same spot can reach a close neighbour. Opened from search, the list, a link or the address, the view still moves to the star.
    const tappedOnMap = this.pickFromMap === true;
    this.pickFromMap = false;
    if (!(tappedOnMap && window.matchMedia("(pointer: coarse)").matches)) {
      this.lookTarget.copy(p);
      if (this.camera.aspect > 1) this.lookTarget.x += 5;
      this.cam.targetRadius = this.camera.aspect < 0.85 ? 46 : 52;
      this.cam.targetTheta = Math.atan2(p.x, p.z) + 0.35;
      this.cam.targetPhi = 1.05;
    }
    this.placeMarker(p);
    this.snapCamera();
  }

  placeMarker(position) {
    if (!this.marker) {
      this.marker = new THREE.Mesh(
        new THREE.RingGeometry(0.7, 0.86, 64),
        new THREE.MeshBasicMaterial({ color: 0xf6e2b8, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      this.scene.add(this.marker);
    }
    this.marker.visible = true;
    this.marker.scale.setScalar(1);
    this.marker.position.copy(position);
    this.marker.quaternion.copy(this.camera.quaternion);
  }

  setConstellation(ids) {
    this.shieldMembers = ids;
    this.clearShield();
    const pts = ids.map((id) => this.byId.get(id)?.position).filter(Boolean);
    if (pts.length < 2) return;
    for (let i = 0; i < pts.length; i += 1) {
      this.addSpoke(pts[i], pts[(i + 1) % pts.length], { color: 0xf0d7a8, opacity: 1 });
    }
  }

  focusConstellation(ids) {
    this.holdCamera();
    const pts = ids.map((id) => this.byId.get(id)?.position).filter(Boolean);
    if (pts.length < 2) return;
    this.framePoints(pts, this.camera.aspect < 0.85 ? 1.7 : 1.42);
    this.lookTarget.y += this.camera.aspect < 0.85 ? 1.4 : 2.2;
    this.cam.targetRadius = Math.max(this.cam.targetRadius, this.camera.aspect < 0.85 ? 26 : 28);
    this.cam.targetPhi = this.camera.aspect < 0.85 ? 0.98 : 0.96;
    this.constellationIds = ids;
    this.setConstellation(ids);
    this.shield.visible = true;
    this.ignite = 0.35;
    this.starMat.uniforms.uIgnite.value = 0.35;
    this.cam.theta = this.cam.targetTheta;
    this.cam.phi = this.cam.targetPhi;
    this.cam.radius = this.cam.targetRadius;
    this.look.copy(this.lookTarget);
  }

  /**
   * After the card closes: drop the selection and its ring, and glide back to the resting home view.
   * The current turn angle is kept, so the galaxy does not swing back to where it started.
   */
  releaseFocus() {
    this.selected = null;
    this.lookTarget.set(0, this.camera.aspect < 0.85 ? -3.6 : -3.1, 0);
    this.cam.targetRadius = this.homeRadius();
    this.cam.targetPhi = this.home.phi;
    this.cam.targetTheta = this.cam.theta;
    if (this.marker) this.marker.visible = false;
    this.snapCamera();
  }

  clearFocus() {
    this.selected = null;
    this.constellationIds = null;
    this.clearLinks();
    this.lookTarget.set(0, this.camera.aspect < 0.85 ? -3.6 : -3.1, 0);
    this.cam.targetRadius = this.homeRadius();
    this.cam.targetTheta = this.home.theta;
    this.cam.targetPhi = this.home.phi;
    this.shield.visible = false;
    this.ignite = 0;
    this.starMat.uniforms.uIgnite.value = 0;
    if (this.marker) this.marker.visible = false;
  }

  startStorm(ids, onCaption) {
    this.holdCamera();
    this.setShield(ids);
    this.shield.visible = false;
    this.storm = { started: nowMs(), ids, onCaption, ignited: 0, waved: false, finished: false };
    this.lookTarget.set(0, 0, 0);
    this.cam.targetRadius = this.stormDistance("hole");
    this.cam.targetPhi = 1.08;
    this.storm.theta0 = this.cam.theta;
    this.cam.targetTheta = this.cam.theta + 0.12;
    this.shards.visible = false;
    while (this.shards.children.length) {
      const child = this.shards.children.pop();
      child.geometry?.dispose();
      child.material?.dispose();
    }
    this.ignite = 0;
    this.starMat.uniforms.uIgnite.value = 0;
  }

  stopStorm() {
    this.storm = null;
    this.stormRate = 1;
    this.dark = 0;
    this.pull = 0;
    this.lens = 0;
    this.ignite = 0;
    this.hole.visible = false;
    this.wave.visible = false;
    this.shards.visible = false;
    this.shield.visible = false;
    this.burst.visible = false;
    this.starMat.uniforms.uPull.value = 0;
    this.starMat.uniforms.uIgnite.value = 0;
    this.starMat.uniforms.uDark.value = 0;
    this.starMat.uniforms.uFocusOn.value = 0;
    this.skyMat.uniforms.uDark.value = 0;
    this.skyStars.material.uniforms.uDark.value = 0;
    this.armMat.uniforms.uDark.value = 0;
    this.coreMat.uniforms.uDark.value = 0;
    this.accretionMat.uniforms.uStrength.value = 0;
    this.photonMat.opacity = 0;
    this.filmDrive = false;
    this.lookTarget.set(0, this.camera.aspect < 0.85 ? -3.6 : -3.1, 0);
    this.cam.targetRadius = this.homeRadius();
    this.cam.targetPhi = this.home.phi;
  }

  shieldLimit() {
    return 16.4;
  }

  breakWave(limit) {
    while (this.shards.children.length) {
      const child = this.shards.children.pop();
      child.geometry?.dispose();
      child.material?.dispose();
    }
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2;
      const piece = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), this.hexMaterial({
        color: 0xffe2b0,
        opacity: 0.95,
        hollow: false,
      }));
      piece.position.set(Math.cos(a) * limit, 0.55, Math.sin(a) * limit);
      piece.userData.out = new THREE.Vector3(Math.cos(a), 0.2, Math.sin(a));
      this.shards.add(piece);
    }
    this.shards.visible = true;
  }

  updateStorm() {
    if (!this.storm) return;
    const t = ((nowMs() - this.storm.started) / 1000) * (this.stormRate || 1);
    const portrait = this.camera.aspect < 0.85;
    this.dark = Math.min(1, t / 1.6);
    this.skyMat.uniforms.uDark.value = this.dark;
    this.skyStars.material.uniforms.uDark.value = this.dark;
    this.armMat.uniforms.uDark.value = this.dark;
    this.coreMat.uniforms.uDark.value = this.dark;
    this.starMat.uniforms.uDark.value = this.dark;
    if (t > 1.15) {
      if (!this.storm.holed) {
        this.storm.holed = true;
        this.storm.onCaption?.("hole", 0);
      }
      this.hole.visible = true;
      this.lens = Math.min(0.72, (t - 1.15) / 1.6);
      this.pull = this.reduced ? 0 : Math.min(1, (t - 1.4) / 2.2);
      this.starMat.uniforms.uPull.value = this.pull;
      this.accretionMat.uniforms.uStrength.value = this.lens;
      this.photonMat.opacity = 1.0 * this.lens;
      if (!this.filmDrive) {
        this.lookTarget.set(0, portrait ? 0.18 : 0.42, 0);
        this.cam.targetRadius = this.stormDistance("hole");
        this.cam.targetPhi = portrait ? 0.84 : 0.98;
        this.cam.targetTheta = (this.storm.theta0 || this.cam.theta) + (this.reduced ? 0 : t * 0.035);
      }
    }
    const marks = [4.8, 7.7, 10.6];
    if (t >= 4.5 && t < 12.3) {
      const index = Math.min(marks.length - 1, Math.max(0, Math.floor((t - 4.5) / 2.9)));
      const item = this.byId.get(this.storm.ids[index]);
      if (!this.filmDrive) {
        this.cam.targetRadius = this.stormDistance("ignite");
        this.cam.targetPhi = portrait ? 0.88 : 0.94;
      }
      this.lens = Math.min(this.lens, 0.22);
      if (item) {
        const star = this.pulledPosition(item);
        if (!this.filmDrive) {
          this.cam.targetTheta = Math.atan2(star.x, star.z) + (portrait ? 0.08 : 0.18);
          this.lookTarget.set(star.x * 0.38, star.y * 0.38 + (portrait ? 0.28 : 0.35), star.z * 0.38);
        }
        this.starMat.uniforms.uFocus.value.copy(item.position);
        this.starMat.uniforms.uFocusOn.value = 1;
        this.burst.visible = true;
        this.burst.position.copy(star);
        this.burst.quaternion.copy(this.camera.quaternion);
        this.burst.material.uniforms.uOpacity.value = 0.95;
        this.placeMarker(star);
      }
    }
    if (t >= 12.3) {
      this.starMat.uniforms.uFocusOn.value = 0;
      if (this.marker) this.marker.visible = false;
      this.burst.visible = false;
      if (!this.filmDrive) {
        this.lookTarget.set(0, portrait ? 0.08 : 0.22, 0);
        this.cam.targetRadius = this.stormDistance("shield");
        this.cam.targetPhi = portrait ? 0.86 : 0.88;
        this.cam.targetTheta = 0.22 + (this.reduced ? 0 : (t - 12.3) * 0.03);
      }
    }
    if (this.shield.visible && this.storm.ids && Math.abs(this.pull - (this.shieldPull || 0)) > 0.04) {
      this.setShield(this.storm.ids);
    }
    marks.forEach((mark, index) => {
      if (t >= mark && this.storm.ignited === index) {
        this.storm.ignited = index + 1;
        this.ignite = this.storm.ignited / marks.length;
        this.starMat.uniforms.uIgnite.value = this.ignite;
        this.storm.onCaption?.(this.storm.ids[index], index);
      }
    });
    if (t < 13.3) this.shield.visible = false;
    if (t >= 13.3 && !this.shield.visible) {
      this.setShield(this.storm.ids);
      this.shield.visible = true;
      this.storm.onCaption?.("shield", 3);
    }
    if (t >= 13.3) this.lens = 0;
    if (t >= 15.1) {
      this.lens = 0;
      const u = Math.min(1, (t - 15.1) / 2.5);
      const limit = this.shieldLimit();
      const radius = 2.8 + Math.min(1, u / 0.78) * (limit - 2.8);
      const hit = u >= 0.78;
      this.wave.visible = !hit;
      this.wave.scale.set(radius, radius, radius);
      this.waveMat.uniforms.uOpacity.value = 0.9;
      if (hit && !this.storm.broken) {
        this.storm.broken = true;
        this.storm.breakAt = t;
        this.breakWave(limit);
      }
      if (!this.storm.waved) {
        this.storm.waved = true;
        this.storm.onCaption?.("wave", 3);
      }
      if (hit && !this.storm.brokeCaption) {
        this.storm.brokeCaption = true;
        this.storm.onCaption?.("break", 3);
      }
    }
    if (this.storm.broken) {
      const age = Math.max(0, t - (this.storm.breakAt || t));
      const fade = Math.max(0, 1 - age / 1.35);
      this.shards.visible = fade > 0.02;
      this.shards.children.forEach((child) => {
        child.position.copy(child.userData.out).multiplyScalar(limitSafe(this.shieldLimit()) + Math.min(age, 1.1) * 1.4);
        child.position.y = 0.7;
        child.material.uniforms.uOpacity.value = fade;
        child.lookAt(this.camera.position);
      });
    }
    if (t >= 20.2 && !this.storm.finished) {
      this.storm.finished = true;
      this.storm.onCaption?.("done", 4);
    }
  }

  drawScene(time) {
    this.core.quaternion.copy(this.camera.quaternion);
    this.starMat.uniforms.uTime.value = time;
    this.accretionMat.uniforms.uTime.value = time;
    const holeNdc = new THREE.Vector3(0, 0, 0).project(this.camera);
    this.lensMat.uniforms.uHole.value.set(holeNdc.x * 0.5 + 0.5, holeNdc.y * 0.5 + 0.5);
    this.lensMat.uniforms.uStrength.value = this.lens;

    const holeOn = this.hole.visible;
    if (holeOn && this.lens > 0.01) this.hole.visible = false;
    this.renderer.setRenderTarget(this.sceneTarget);
    this.renderer.render(this.scene, this.camera);
    let source = this.sceneTarget.texture;
    if (this.lens > 0.01) {
      this.quad.material = this.lensMat;
      this.renderer.setRenderTarget(this.lensTarget);
      this.renderer.render(this.quadScene, this.quadCam);
      source = this.lensTarget.texture;
    }
    if (holeOn && this.lens > 0.01) {
      this.hole.visible = true;
      const hidden = [];
      for (const child of this.scene.children) {
        if (child !== this.hole && child.visible) {
          child.visible = false;
          hidden.push(child);
        }
      }
      this.renderer.autoClear = false;
      this.renderer.setRenderTarget(this.lensTarget);
      this.renderer.render(this.scene, this.camera);
      this.renderer.autoClear = true;
      for (const child of hidden) child.visible = true;
    }
    this.brightMat.uniforms.tScene.value = source;
    this.quad.material = this.brightMat;
    this.renderer.setRenderTarget(this.brightTarget);
    this.renderer.render(this.quadScene, this.quadCam);

    this.blurMat.uniforms.tScene.value = this.brightTarget.texture;
    this.blurMat.uniforms.uDir.value.set(1.6 / this.brightTarget.width, 0);
    this.quad.material = this.blurMat;
    this.renderer.setRenderTarget(this.blurTarget);
    this.renderer.render(this.quadScene, this.quadCam);

    this.blurMat.uniforms.tScene.value = this.blurTarget.texture;
    this.blurMat.uniforms.uDir.value.set(0, 1.6 / this.blurTarget.height);
    this.quad.material = this.blurMat;
    this.renderer.setRenderTarget(this.brightTarget);
    this.renderer.render(this.quadScene, this.quadCam);

    this.compositeMat.uniforms.tScene.value = source;
    this.compositeMat.uniforms.tBloom.value = this.brightTarget.texture;
    this.compositeMat.uniforms.uBloom.value = this.quality === 0 ? 0.55 : 0.95;
    this.quad.material = this.compositeMat;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  step(dt, time) {
    if (this.intro) {
      const u = Math.min(1, (nowMs() - this.intro.started) / (this.intro.dur * 1000));
      const ease = 1 - (1 - u) ** 3;
      const home = this.homeRadius();
      this.cam.targetRadius = home * (1.06 - ease * 0.06);
      this.cam.targetPhi = 1.06 + ease * (this.home.phi - 1.06);
      this.cam.targetTheta = 0.42 + ease * (this.home.theta - 0.42);
      if (u >= 1) this.finishIntro();
    } else if (!this.pointer.down && !this.reduced && !this.storm && !this.film) {
      this.cam.targetTheta += dt * 0.016;
    }

    this.updateStorm();
    const damp = this.still || this.film ? 1 : this.storm ? 0.28 : 0.055;
    this.cam.theta += (this.cam.targetTheta - this.cam.theta) * damp;
    this.cam.phi += (this.cam.targetPhi - this.cam.phi) * damp;
    this.cam.radius += (this.cam.targetRadius - this.cam.radius) * damp;
    const { theta, phi, radius } = this.cam;
    this.look.lerp(this.lookTarget, this.still || this.film ? 1 : this.storm ? 0.22 : 0.07);
    const ox = this.filmDrive ? this.look.x : 0;
    const oy = this.filmDrive ? this.look.y : 0;
    const oz = this.filmDrive ? this.look.z : 0;
    this.camera.position.set(
      ox + radius * Math.sin(phi) * Math.sin(theta),
      oy + radius * Math.cos(phi),
      oz + radius * Math.sin(phi) * Math.cos(theta),
    );
    this.camera.lookAt(this.look);
    if (this.marker?.visible) this.marker.quaternion.copy(this.camera.quaternion);
    if (this.burst?.visible) this.burst.quaternion.copy(this.camera.quaternion);
    if (this.shield?.visible) {
      for (const child of this.shield.children) {
        if (child.userData.hex) child.lookAt(this.camera.position);
      }
    }
    this.drawScene(time);
  }

  renderFrame(timeSec) {
    this.filmTime = timeSec;
    this.step(1 / 24, timeSec);
  }

  loop() {
    // The historical atlas covers the whole map; don't spend frames drawing behind it.
    if (document.body.classList.contains("timeline-open")) {
      this.lastNow = nowMs();
      this.raf = requestAnimationFrame(() => this.loop());
      return;
    }
    const now = nowMs();
    const dt = Math.min(0.05, (now - (this.lastNow || now)) / 1000 || 0.016);
    this.lastNow = now;
    this.elapsed = (this.elapsed || 0) + dt;
    this.step(dt, this.elapsed);

    this.frames = (this.frames || 0) + 1;
    this.fpsTime = (this.fpsTime || 0) + dt;
    // Check early and often at first, so a weak device drops to a lighter picture within about a second.
    const window_ = (this.qualityChecks || 0) < 3 ? 0.6 : 1.5;
    if (this.fpsTime > window_) {
      const fps = this.frames / this.fpsTime;
      this.qualityChecks = (this.qualityChecks || 0) + 1;
      if (!this.lockQuality && fps < 36 && this.quality > 0) {
        this.quality = fps < 20 ? 0 : this.quality - 1;
        this.arms.geometry.setDrawRange(0, this.quality === 0 ? 7000 : 18000);
        this.resize();
      } else if (!this.lockQuality && fps < 24 && this.quality === 0 && !this.lowPower) {
        // Still slow at the lowest level: draw fewer pixels and fewer arm particles.
        this.lowPower = true;
        this.arms.geometry.setDrawRange(0, 3500);
        this.resize();
      }
      this.frames = 0;
      this.fpsTime = 0;
    }
    this.raf = requestAnimationFrame(() => this.loop());
  }
}

function limitSafe(value) {
  return value;
}

export { STATUS_COLOR };
