import * as THREE from 'three';
import { applyIntro } from '../engine/effects';
import { hexToRgb, makeGrid, setCell, type Grid } from '../engine/grid';
import { clipTime, pose } from '../engine/motion';
import { charAspect, sortByInk } from '../engine/painter';
import { fitCols, RAMPS, sizeOf, type AnimState } from '../state';
import { bake, type Baked } from './bake';
import { disposeSubject, type Subject } from './objects';

const SS = 2; // samples per cell, each way

export const animGridSize = (a: AnimState): [number, number] => {
  const [W, H] = sizeOf(a), asp = charAspect(a.font), cols = fitCols(a.cols, a, asp);
  return [cols, Math.max(4, Math.round((H / W) * cols * asp))];
};

/** Draws a 3D subject very small, then swaps each tiny pixel block for a character. */
export class AsciiRenderer {
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  private key = new THREE.DirectionalLight(0xffffff, 3);
  private fill = new THREE.DirectionalLight(0xffffff, 0.35);
  private ambient = new THREE.AmbientLight(0xffffff, 0.28);
  private rig = new THREE.Group(); // view angle
  private spin = new THREE.Group(); // motion
  private mixer: THREE.AnimationMixer | null = null;
  private action = -1;
  private px = new Uint8Array(0);
  private range: [number, number] = [0, 1];
  private rangeKey = '';
  private rampCache: [string, string] = ['', ''];
  subject: Subject | null = null;
  lost = false;

  constructor() {
    this.gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    this.gl.setPixelRatio(1);
    this.gl.setClearColor(0, 0);
    this.gl.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    this.gl.domElement.addEventListener('webglcontextrestored', () => { this.lost = false; });
    this.rig.add(this.spin);
    this.fill.position.set(0.5, -0.4, 1);
    this.scene.add(this.rig, this.key, this.fill, this.ambient);
    this.camera.position.z = 4.2;
  }

  setSubject(s: Subject) {
    if (this.subject) { this.spin.remove(this.subject.object); disposeSubject(this.subject); }
    this.subject = s;
    this.spin.add(s.object);
    this.mixer = s.clips.length ? new THREE.AnimationMixer(s.object) : null;
    this.action = -1;
    this.rangeKey = '';
  }

  private place(a: AnimState, phase: number) {
    const s = this.subject!;
    const p = pose(a.motion, phase, a.turns);
    this.spin.rotation.set(p.rx, p.ry, p.rz);
    this.spin.position.y = p.y;
    this.spin.scale.setScalar(p.s);
    this.rig.rotation.set(THREE.MathUtils.degToRad(a.pitch), THREE.MathUtils.degToRad(a.yaw), 0, 'XYZ');
    if (this.mixer) {
      const i = Math.min(a.clipIndex, s.clips.length - 1);
      if (i !== this.action) {
        this.mixer.stopAllAction();
        this.mixer.clipAction(s.clips[i]).reset().play();
        this.action = i;
      }
      this.mixer.setTime(clipTime(phase, a.duration, s.clips[i].duration, a.clipSpeed));
    }
    const az = THREE.MathUtils.degToRad(a.light), el = THREE.MathUtils.degToRad(a.lightY);
    this.key.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(5);
  }

  private shoot(a: AnimState, cols: number, rows: number): Uint8Array {
    const w = cols * SS, h = rows * SS;
    const size = this.gl.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h) this.gl.setSize(w, h, false);
    const [W, H] = sizeOf(a);
    const asp = W / H;
    this.camera.aspect = asp;
    // keep the unit sphere inside the shorter side
    const half = Math.tan(THREE.MathUtils.degToRad(16));
    const sphere = 1.12 / Math.sin(Math.atan(half * Math.min(1, asp)));
    // objects that stay upright can come closer: fit their real width and height instead
    const u = this.subject!.object.userData as { reach: number; tall: number };
    const lean = Math.abs(THREE.MathUtils.degToRad(a.pitch)) + (a.motion === 'float' ? 0.2 : 0);
    const tall = u.tall * Math.cos(lean) + u.reach * Math.sin(lean) + (a.motion === 'float' ? 0.08 : a.motion === 'bounce' ? 0.25 : 0);
    const grow = a.motion === 'pulse' ? 1.08 : 1;
    const upright = (Math.max((tall * 1.1) / half, (u.reach * 1.1) / (half * asp)) + u.reach) * grow;
    this.camera.position.z = (a.motion === 'tumble' ? sphere : Math.min(sphere * grow * (a.motion === 'bounce' ? 1.3 : 1), upright)) / a.zoom;
    this.camera.updateProjectionMatrix();
    this.gl.render(this.scene, this.camera);
    const n = w * h * 4;
    if (this.px.length !== n) this.px = new Uint8Array(n);
    const g = this.gl.getContext();
    g.bindFramebuffer(g.FRAMEBUFFER, null);
    g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, this.px);
    return this.px;
  }

  /** One exposure per subject and light, measured over a full turn, so brightness never flickers. */
  private expose(a: AnimState) {
    const key = [a.light, a.lightY, a.motion, a.yaw, a.pitch, a.turns, this.subject!.object.uuid].join('|');
    if (key === this.rangeKey) return;
    this.rangeKey = key;
    const hist = new Uint32Array(256);
    let total = 0;
    for (let k = 0; k < 6; k++) {
      this.place(a, k / 6);
      const p = this.shoot(a, 48, 48);
      for (let i = 0; i < p.length; i += 4) {
        const al = p[i + 3];
        if (al < 200) continue;
        hist[Math.min(255, Math.round((p[i] * 0.2126 + p[i + 1] * 0.7152 + p[i + 2] * 0.0722) * (255 / al)))]++;
        total++;
      }
    }
    const at = (q: number) => { let n = 0; for (let i = 0; i < 256; i++) { n += hist[i]; if (n >= total * q) return i / 255; } return 1; };
    const lo = at(0.02), hi = at(0.985);
    this.range = total && hi - lo > 0.08 ? [lo, hi] : [0, Math.max(hi, 0.2)];
  }

  private ramp(a: AnimState): string[] {
    const raw = a.ramp === 'custom' ? a.chars : RAMPS[a.ramp];
    if (a.ramp === 'custom' || a.ramp === 'digits') {
      const key = raw + a.font;
      if (this.rampCache[0] !== key) this.rampCache = [key, sortByInk(raw, a.font) || '.'];
      return [...this.rampCache[1]];
    }
    return [...raw];
  }

  /** Everything a separate program needs to draw this the same way. */
  async export(a: AnimState): Promise<{ baked: Baked; range: [number, number]; ramp: string[] }> {
    const s = this.subject;
    if (!s) throw new Error('Nothing to draw yet.');
    this.expose(a);
    const range: [number, number] = [...this.range];
    this.place(a, 0);
    const clip = this.mixer ? s.clips[Math.min(a.clipIndex, s.clips.length - 1)] : null;
    const baked = await bake(s, {
      colour: a.color === 'object',
      clipSeconds: clip?.duration ?? 0,
      poseAt: (f) => { if (clip) this.mixer!.setTime(f * clip.duration); },
      inverse: () => this.spin.matrixWorld.clone().invert(),
    });
    return { baked, range, ramp: this.ramp(a) };
  }

  /** t is seconds into the clip. Same inputs always give the same frame. */
  frame(a: AnimState, t: number, code: string, size?: [number, number]): Grid {
    const [cols, rows] = size ?? animGridSize(a);
    const out = makeGrid(cols, rows);
    if (!this.subject || this.lost) return out;
    const phase = Math.min(1, Math.max(0, t / a.duration));
    this.expose(a);
    this.place(a, phase);
    const p = this.shoot(a, cols, rows);
    const w = cols * SS, h = rows * SS;
    const n = cols * rows;
    const lum = new Float32Array(n), cov = new Float32Array(n), rgb = new Float32Array(n * 3);
    for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++) {
      let R = 0, G = 0, B = 0, A = 0;
      for (let y = 0; y < SS; y++) for (let x = 0; x < SS; x++) {
        const j = ((h - 1 - (r * SS + y)) * w + c * SS + x) * 4; // WebGL rows run bottom to top
        R += p[j]; G += p[j + 1]; B += p[j + 2]; A += p[j + 3];
      }
      cov[i] = A / (255 * SS * SS);
      if (A > 0) {
        rgb[i * 3] = (R / A) * 255; rgb[i * 3 + 1] = (G / A) * 255; rgb[i * 3 + 2] = (B / A) * 255;
        lum[i] = (R * 0.2126 + G * 0.7152 + B * 0.0722) / A;
      }
    }
    const [lo, hi] = this.range;
    const ramp = this.ramp(a), steps = ramp.length;
    const flat = this.subject.flat;
    const ink = hexToRgb(a.ink), ink2 = hexToRgb(a.ink2);
    const chars = a.fill === 'code' ? [...code.replace(/\s+/g, '')] : [];
    if (a.fill === 'code' && !chars.length) chars.push('0');
    for (let i = 0; i < n; i++) {
      if (cov[i] < 0.35) continue;
      let v = Math.min(1, Math.max(0, (lum[i] - lo) / (hi - lo || 1)));
      if (!flat) v = Math.pow(v, 1.6); // screen brightness back to light, so every step of the set gets used
      v = Math.min(1, Math.max(0, (v - 0.5) * a.contrast + 0.5));
      let ch: string;
      if (a.fill === 'code') ch = chars[i % chars.length];
      else if (flat) { // pictures may go fully blank in the dark
        const k = Math.min(steps, Math.floor(v * (steps + 1)));
        if (k === 0) continue;
        ch = ramp[k - 1];
      } else ch = ramp[Math.min(steps - 1, Math.floor(v * steps))];
      if (a.edges) ch = edgeChar(cov, lum, i, cols, rows) ?? ch;
      let col: [number, number, number];
      if (a.color === 'object') {
        // keep hue, but never let a covered cell vanish into the background
        const m = Math.max(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], 1);
        const k = Math.max(1, 70 / m);
        col = [Math.min(255, rgb[i * 3] * k + 12), Math.min(255, rgb[i * 3 + 1] * k + 12), Math.min(255, rgb[i * 3 + 2] * k + 12)];
      } else if (a.color === 'gradient') {
        const m = v;
        col = [ink2[0] + (ink[0] - ink2[0]) * m, ink2[1] + (ink[1] - ink2[1]) * m, ink2[2] + (ink[2] - ink2[2]) * m];
      } else col = ink;
      // code keeps its characters, so brightness has to come from the ink itself
      const alpha = a.fill === 'code' ? 28 + 227 * v : a.ramp === 'binary' || a.ramp === 'digits' ? 70 + 185 * v : 255;
      setCell(out, i, ch.codePointAt(0)!, col[0], col[1], col[2], alpha);
    }
    if (a.intro === 'none') return out;
    const len = Math.min(a.introLen, a.duration * (a.outro ? 0.45 : 0.9));
    let pr = t / len;
    let kind = a.intro;
    if (a.outro && t > a.duration - len) { pr = (a.duration - t) / len; if (kind === 'code') kind = 'dissolve'; }
    return applyIntro(out, kind, Math.max(0, pr), code.split('\n'), ink);
  }
}

/** Picks a line character along strong outlines, by the direction of the edge. */
function edgeChar(cov: Float32Array, lum: Float32Array, i: number, cols: number, rows: number): string | null {
  const c = i % cols, r = (i / cols) | 0;
  if (c < 1 || r < 1 || c >= cols - 1 || r >= rows - 1) return null;
  const f = (k: number) => (cov[k] < 0.35 ? -0.9 : lum[k]);
  const gx = f(i + 1 - cols) + 2 * f(i + 1) + f(i + 1 + cols) - f(i - 1 - cols) - 2 * f(i - 1) - f(i - 1 + cols);
  const gy = f(i + cols - 1) + 2 * f(i + cols) + f(i + cols + 1) - f(i - cols - 1) - 2 * f(i - cols) - f(i - cols + 1);
  if (Math.hypot(gx, gy) < 2.2) return null;
  // cells are taller than wide, so straighten the angle first
  const ang = ((Math.atan2(gy * 0.6, gx) * 180) / Math.PI + 180) % 180;
  return ang < 22 || ang > 158 ? '|' : ang < 68 ? '/' : ang < 112 ? '-' : '\\';
}
