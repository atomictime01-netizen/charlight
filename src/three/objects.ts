import * as THREE from 'three';
import { trace, type Outline } from './trace';
import type { Shape } from '../state';

/** Something the ASCII renderer can draw. */
export interface Subject {
  object: THREE.Object3D;
  clips: THREE.AnimationClip[];
  /** pictures and videos: brightness comes from the picture, not from lighting */
  flat: boolean;
  /** moves moving pictures to a time in seconds */
  seek?: (t: number) => Promise<void> | void;
  mediaLength?: number;
  play?: (on: boolean) => void;
  dispose?: () => void;
  note?: string;
}

const mat = (color = 0xffffff, o: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, side: THREE.DoubleSide, ...o });

interface Extent { r: number; reach: number; tall: number }
/** Farthest vertex from a point: overall, sideways (while turning) and up/down. */
function measure(obj: THREE.Object3D, c: THREE.Vector3): Extent {
  const e = { r: 0, reach: 0, tall: 0 };
  const v = new THREE.Vector3();
  obj.updateMatrixWorld(true);
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    const pos = m.geometry?.attributes?.position;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 4000));
    for (let i = 0; i < pos.count; i += step) {
      if (m.isMesh) m.getVertexPosition(i, v); else v.fromBufferAttribute(pos, i);
      v.applyMatrix4(m.matrixWorld).sub(c);
      e.r = Math.max(e.r, v.length());
      e.reach = Math.max(e.reach, Math.hypot(v.x, v.z));
      e.tall = Math.max(e.tall, Math.abs(v.y));
    }
  });
  return e;
}

/** Centres an object and scales it to fit a sphere of radius 1, counting every pose of its own animation. */
export function normalise(obj: THREE.Object3D, clips: THREE.AnimationClip[] = []): THREE.Group {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj, true);
  if (box.isEmpty()) throw new Error('This file has no visible shape in it.');
  const c = box.getCenter(new THREE.Vector3());
  const ext = measure(obj, c);
  if (clips.length) {
    const mixer = new THREE.AnimationMixer(obj);
    for (const clip of clips.slice(0, 6)) {
      mixer.stopAllAction();
      mixer.clipAction(clip).reset().play();
      for (let k = 0; k < 8; k++) {
        mixer.setTime((clip.duration * k) / 8);
        const e = measure(obj, c);
        // root motion can walk a model far away; do not shrink it to a dot for that
        ext.r = Math.max(ext.r, Math.min(e.r, ext.r * 1.6));
        ext.reach = Math.max(ext.reach, Math.min(e.reach, ext.r));
        ext.tall = Math.max(ext.tall, Math.min(e.tall, ext.r));
      }
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(obj);
  }
  const inner = new THREE.Group();
  inner.add(obj);
  inner.position.copy(c).negate();
  const outer = new THREE.Group();
  outer.add(inner);
  const r = ext.r || 1;
  outer.scale.setScalar(1 / r);
  outer.userData.reach = ext.reach / r;
  outer.userData.tall = ext.tall / r;
  return outer;
}

const still = (object: THREE.Object3D): Subject => ({ object: normalise(object), clips: [], flat: false });

export function makeShape(name: Shape): Subject {
  switch (name) {
    case 'donut': return still(new THREE.Mesh(new THREE.TorusGeometry(1, 0.5, 48, 120), mat()));
    case 'sphere': return still(ball());
    case 'cube': {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat());
      m.rotation.set(0.62, 0.5, 0); // corner on, so it never starts as a flat square
      return still(m);
    }
    case 'knot': return still(new THREE.Mesh(new THREE.TorusKnotGeometry(1, 0.32, 220, 28), mat()));
    case 'gem': return still(new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), mat(0xffffff, { flatShading: true })));
    case 'heart': return still(extrude(heartShape(), 0.7, 0.2));
    case 'star': return still(extrude(starShape(), 0.5, 0.12));
    case 'helix': return still(helix());
    case 'mug': return still(mug());
    case 'rocket': return still(rocket());
    case 'robot': return robot();
  }
}

/** A panelled ball: a plain one would look frozen while it turns. */
function ball() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff'; x.fillRect(0, 0, 256, 128);
  x.fillStyle = '#8a8a8a';
  for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2) x.fillRect(i * 32, j * 32, 32, 32);
  return new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), mat(0xffffff, { map: canvasTexture(c) }));
}
function heartShape() {
  const s = new THREE.Shape();
  s.moveTo(0, 0.6);
  s.bezierCurveTo(0, 1.1, -1.15, 1.25, -1.15, 0.45);
  s.bezierCurveTo(-1.15, -0.25, -0.35, -0.7, 0, -1.15);
  s.bezierCurveTo(0.35, -0.7, 1.15, -0.25, 1.15, 0.45);
  s.bezierCurveTo(1.15, 1.25, 0, 1.1, 0, 0.6);
  return s;
}
function starShape() {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.45 : 1.1;
    if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r); else s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  return s;
}
function extrude(shape: THREE.Shape, depth: number, bevel: number) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 5, curveSegments: 24 });
  return new THREE.Mesh(g, mat());
}
function helix() {
  const g = new THREE.Group(), m = mat(), h = 3.2, n = 14;
  const strand = (off: number) => {
    const pts = Array.from({ length: 80 }, (_, i) => {
      const t = i / 79, a = t * Math.PI * 4 + off;
      return new THREE.Vector3(Math.cos(a) * 0.75, (t - 0.5) * h, Math.sin(a) * 0.75);
    });
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 160, 0.16, 14), m));
  };
  strand(0); strand(Math.PI);
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, a = t * Math.PI * 4;
    const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.5, 10), m);
    rung.position.y = (t - 0.5) * h;
    rung.rotation.set(0, -a, Math.PI / 2);
    g.add(rung);
  }
  return g;
}
function mug() {
  const g = new THREE.Group(), m = mat();
  const p = [[0, -0.9], [0.75, -0.9], [0.8, -0.85], [0.8, 0.9], [0.68, 0.9], [0.68, -0.72], [0, -0.72]].map(([x, y]) => new THREE.Vector2(x, y));
  g.add(new THREE.Mesh(new THREE.LatheGeometry(p, 64), m));
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.13, 18, 40, Math.PI * 1.2), m);
  handle.position.set(0.82, 0, 0);
  handle.rotation.z = -Math.PI * 0.6;
  g.add(handle);
  return g;
}
function rocket() {
  const g = new THREE.Group();
  const body = [[0, 1.6], [0.14, 1.4], [0.34, 0.95], [0.46, 0.35], [0.46, -0.4], [0.34, -1], [0, -1]].map(([x, y]) => new THREE.Vector2(x, y));
  g.add(new THREE.Mesh(new THREE.LatheGeometry(new THREE.SplineCurve(body).getPoints(40), 48), mat(0xf2f2f2)));
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Shape();
    s.moveTo(0.3, -0.2); s.lineTo(0.95, -1.05); s.lineTo(0.95, -1.4); s.lineTo(0.3, -0.95); s.closePath();
    const fin = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false }), mat(0xe2564b));
    fin.geometry.translate(0, 0, -0.05);
    fin.rotation.y = (i * Math.PI * 2) / 3;
    g.add(fin);
  }
  const port = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.06, 14, 30), mat(0x4b8fe2));
  port.position.set(0, 0.5, 0.44);
  g.add(port);
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 0.3, 32, 1, true), mat(0x777777));
  nozzle.position.y = -1.12;
  g.add(nozzle);
  return g;
}

/** A little walker with its own animation clips, the same kind a GLB character carries. */
export function robotRig(): { root: THREE.Group; clips: THREE.AnimationClip[] } {
  const root = new THREE.Group();
  const box = (w: number, h: number, d: number, c: number) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c));
  const part = (name: string, x: number, y: number, mesh: THREE.Mesh, my: number) => {
    const j = new THREE.Group();
    j.name = name; j.position.set(x, y, 0); mesh.position.y = my; j.add(mesh); root.add(j);
    return j;
  };
  const torso = part('torso', 0, 0, box(0.9, 1, 0.55, 0xe8e8e8), 0.5);
  const head = new THREE.Group();
  head.name = 'head'; head.position.y = 1.08;
  const skull = box(0.75, 0.6, 0.6, 0xd8d8d8); skull.position.y = 0.34; head.add(skull);
  for (const x of [-0.17, 0.17]) { const eye = box(0.14, 0.16, 0.06, 0x111111); eye.position.set(x, 0.38, 0.31); head.add(eye); }
  torso.add(head);
  part('armL', -0.6, 0.95, box(0.24, 0.95, 0.28, 0xbdbdbd), -0.42);
  part('armR', 0.6, 0.95, box(0.24, 0.95, 0.28, 0xbdbdbd), -0.42);
  part('legL', -0.25, 0, box(0.3, 1, 0.36, 0xa8a8a8), -0.5);
  part('legR', 0.25, 0, box(0.3, 1, 0.36, 0xa8a8a8), -0.5);
  const times = Array.from({ length: 17 }, (_, i) => (i / 16) * 1);
  const swing = (node: string, axis: [number, number, number], f: (a: number) => number) => {
    const q = new THREE.Quaternion(), ax = new THREE.Vector3(...axis);
    return new THREE.QuaternionKeyframeTrack(`${node}.quaternion`, times, times.flatMap((t) => q.setFromAxisAngle(ax, f(t * Math.PI * 2)).toArray()));
  };
  const X: [number, number, number] = [1, 0, 0], Z: [number, number, number] = [0, 0, 1], Y: [number, number, number] = [0, 1, 0];
  const walk = new THREE.AnimationClip('Walk', 1, [
    swing('legL', X, (a) => Math.sin(a) * 0.75), swing('legR', X, (a) => -Math.sin(a) * 0.75),
    swing('armL', X, (a) => -Math.sin(a) * 0.8), swing('armR', X, (a) => Math.sin(a) * 0.8),
    swing('head', Y, (a) => Math.sin(a) * 0.15),
  ]);
  const wave = new THREE.AnimationClip('Wave', 1, [
    swing('armR', Z, (a) => 2.5 + Math.sin(a * 2) * 0.35), swing('head', Z, (a) => Math.sin(a) * 0.15),
  ]);
  return { root, clips: [walk, wave] };
}
function robot(): Subject {
  const { root, clips } = robotRig();
  return { object: normalise(root, clips), clips, flat: false };
}

/** Turns traced outlines into a solid, optionally wearing the picture they came from. */
function solid(outlines: Outline[], w: number, h: number, depth: number, texture?: THREE.Texture): THREE.Mesh {
  if (!outlines.length) throw new Error('Nothing visible to turn into a shape.');
  const s = 2 / Math.max(w, h);
  const to = (p: [number, number][]) => p.map(([x, y]) => new THREE.Vector2((x - w / 2) * s, (h / 2 - y) * s));
  const shapes = outlines.map((o) => {
    const sh = new THREE.Shape(to(o.outer));
    sh.holes = o.holes.map((hl) => new THREE.Path(to(hl)));
    return sh;
  });
  const g = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 1 });
  g.translate(0, 0, -depth / 2);
  if (texture) {
    const pos = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (w * s) + 0.5, pos.getY(i) / (h * s) + 0.5);
  }
  return new THREE.Mesh(g, mat(0xffffff, texture ? { map: texture } : {}));
}

function alphaOf(c: HTMLCanvasElement): { alpha: Float32Array; transparent: number } {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
  const alpha = new Float32Array(c.width * c.height);
  let clear = 0;
  for (let i = 0; i < alpha.length; i++) { alpha[i] = d[i * 4 + 3] / 255; if (alpha[i] < 0.5) clear++; }
  return { alpha, transparent: clear / alpha.length };
}

/** Any words, in any script or emoji: drawn once, traced, then given depth. */
export function makeText(word: string, depth: number): Subject {
  const lines = (word.trim() ? word : '?').split(/\n|\\n/).slice(0, 4);
  const size = 150, c = document.createElement('canvas');
  const font = `800 ${size}px "Arial Black", "Segoe UI Black", system-ui, sans-serif`;
  let x = c.getContext('2d')!;
  x.font = font;
  const w = Math.min(3000, Math.ceil(Math.max(...lines.map((l) => x.measureText(l).width))) + 40);
  c.width = w; c.height = Math.ceil(lines.length * size * 1.12 + 40);
  x = c.getContext('2d')!;
  x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff';
  lines.forEach((l, i) => x.fillText(l, w / 2, 20 + size * 1.12 * (i + 0.5), w - 20));
  return still(solid(trace(alphaOf(c).alpha, c.width, c.height), c.width, c.height, depth));
}

function canvasTexture(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Cut-outs (logos, stickers, SVG) become solid. Full photos become a gently raised relief. */
export function makePicture(img: CanvasImageSource, iw: number, ih: number, depth: number): Subject {
  const k = Math.min(1, 512 / Math.max(iw, ih)) || 1;
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(iw * k)); c.height = Math.max(2, Math.round(ih * k));
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(img, 0, 0, c.width, c.height);
  const { alpha, transparent } = alphaOf(c);
  if (transparent > 0.03) {
    const mesh = solid(trace(alpha, c.width, c.height), c.width, c.height, depth, canvasTexture(fadeEdges(c)));
    return still(mesh);
  }
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const W = 120, H = Math.max(2, Math.round((W * c.height) / c.width));
  const g = new THREE.PlaneGeometry(2, (2 * c.height) / c.width, W, H);
  const pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const px = Math.min(c.width - 1, Math.floor(uv.getX(i) * c.width)), py = Math.min(c.height - 1, Math.floor((1 - uv.getY(i)) * c.height));
    let n = 0, sum = 0;
    for (let dy = -3; dy <= 3; dy += 3) for (let dx = -3; dx <= 3; dx += 3) {
      const j = (Math.min(c.height - 1, Math.max(0, py + dy)) * c.width + Math.min(c.width - 1, Math.max(0, px + dx))) * 4;
      sum += d[j] * 0.299 + d[j + 1] * 0.587 + d[j + 2] * 0.114; n++;
    }
    pos.setZ(i, (sum / n / 255 - 0.5) * depth * 0.6);
  }
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: canvasTexture(c), side: THREE.DoubleSide }));
  return { object: normalise(mesh), clips: [], flat: true, note: 'This photo has no transparent background, so it became a raised relief. It looks best with Swing or Float.' };
}
/** Spreads edge colours into transparent pixels so the sides of a cut-out are not black. */
function fadeEdges(c: HTMLCanvasElement) {
  const out = document.createElement('canvas');
  out.width = c.width; out.height = c.height;
  const x = out.getContext('2d')!;
  for (const r of [6, 4, 2, 1]) for (let a = 0; a < 8; a++) x.drawImage(c, Math.cos((a * Math.PI) / 4) * r, Math.sin((a * Math.PI) / 4) * r);
  x.drawImage(c, 0, 0);
  return out;
}

const flatPlane = (tex: THREE.Texture, w: number, h: number) =>
  normalise(new THREE.Mesh(new THREE.PlaneGeometry(2, (2 * h) / w), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })));

async function makeVideo(url: string): Promise<Subject> {
  const v = document.createElement('video');
  v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  await new Promise<void>((ok, no) => {
    v.onloadeddata = () => ok();
    v.onerror = () => no(new Error('This browser cannot play that video.'));
  });
  const tex = new THREE.VideoTexture(v);
  tex.colorSpace = THREE.SRGBColorSpace;
  return {
    object: flatPlane(tex, v.videoWidth, v.videoHeight), clips: [], flat: true, mediaLength: v.duration,
    play: (on) => { if (on) void v.play().catch(() => {}); else v.pause(); },
    seek: (t) => new Promise<void>((ok) => {
      const to = Math.min(v.duration - 0.01, t % v.duration);
      if (Math.abs(v.currentTime - to) < 0.004 && v.readyState >= 2) { tex.needsUpdate = true; ok(); return; }
      const timer = setTimeout(done, 1500);
      function done() { clearTimeout(timer); tex.needsUpdate = true; ok(); }
      v.addEventListener('seeked', done, { once: true });
      v.currentTime = to;
    }),
    dispose: () => { v.pause(); v.removeAttribute('src'); v.load(); tex.dispose(); },
    note: 'Videos play on a flat screen, so they look best with Swing or Still.',
  };
}

interface Decoded { image: VideoFrame }
interface Decoder { tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null }; completed: Promise<void>; decode(o: { frameIndex: number }): Promise<Decoded>; close(): void }

async function makeGif(file: File): Promise<Subject> {
  const Ctor = (window as unknown as { ImageDecoder?: new (o: { data: ReadableStream; type: string }) => Decoder }).ImageDecoder;
  if (!Ctor) throw new Error('This browser cannot read GIF frames. Convert it to MP4, or use Chrome, Edge or Firefox.');
  const dec = new Ctor({ data: file.stream(), type: 'image/gif' });
  await dec.tracks.ready;
  await dec.completed;
  const count = Math.min(240, dec.tracks.selectedTrack?.frameCount ?? 1);
  const c = document.createElement('canvas');
  const frames: ImageBitmap[] = [], ends: number[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const { image } = await dec.decode({ frameIndex: i });
    total += (image.duration ?? 100_000) / 1e6;
    ends.push(total);
    const k = Math.min(1, 480 / Math.max(image.displayWidth, image.displayHeight));
    frames.push(await createImageBitmap(image, { resizeWidth: Math.max(1, Math.round(image.displayWidth * k)), resizeHeight: Math.max(1, Math.round(image.displayHeight * k)) }));
    image.close();
  }
  dec.close();
  c.width = frames[0].width; c.height = frames[0].height;
  const x = c.getContext('2d')!;
  const tex = canvasTexture(c);
  let shown = -1;
  const seek = (t: number) => {
    const m = t % (total || 1);
    let i = ends.findIndex((e) => m < e);
    if (i < 0) i = frames.length - 1;
    if (i === shown) return;
    shown = i;
    x.clearRect(0, 0, c.width, c.height);
    x.drawImage(frames[i], 0, 0);
    tex.needsUpdate = true;
  };
  seek(0);
  return { object: flatPlane(tex, c.width, c.height), clips: [], flat: true, mediaLength: total, seek, dispose: () => { frames.forEach((f) => f.close()); tex.dispose(); } };
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch { throw new Error('This image could not be read.'); }
  return img;
}

/** SVGs without a size draw as nothing in some browsers, so give them one. */
async function svgUrl(file: File): Promise<string> {
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.nodeName !== 'svg') throw new Error('This SVG could not be read.');
  const vb = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const w = parseFloat(svg.getAttribute('width') ?? '') || vb[2] || 512, h = parseFloat(svg.getAttribute('height') ?? '') || vb[3] || 512;
  if (!svg.hasAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const k = 512 / Math.max(w, h);
  svg.setAttribute('width', String(w * k)); svg.setAttribute('height', String(h * k));
  return URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
}

const MAX_BYTES = 200 * 1024 * 1024;
const MAX_UNZIPPED = 600 * 1024 * 1024;

const extOf = (n: string) => n.toLowerCase().split('.').pop() ?? '';
const baseOf = (n: string) => decodeURIComponent(n.replace(/%(?![0-9a-f]{2})/gi, '%25')).split(/[?#]/)[0].split(/[\\/]/).pop()!.toLowerCase();
const MODELS = ['glb', 'gltf', 'blend', 'fbx', 'usdz', 'usdc', 'usda', 'usd', 'dae', 'obj', '3mf', '3ds', 'kmz', 'stl', 'ply', 'wrl', 'lwo', 'amf', 'vox', 'drc'];
const MEDIA = ['svg', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm', 'mov'];
/** Formats people drop by mistake, with what to do instead. */
const INSTEAD: Record<string, string> = {
  blend1: 'Rename this backup file to end in .blend and try again.',
  max: 'For 3ds Max, export FBX or GLB.', ma: 'For Maya, export FBX or GLB.', mb: 'For Maya, export FBX or GLB.',
  c4d: 'For Cinema 4D, export FBX or GLB.', skp: 'For SketchUp, export DAE or GLB.', ztl: 'For ZBrush, export OBJ.',
  step: 'CAD files need converting first. Export STL or GLB.', stp: 'CAD files need converting first. Export STL or GLB.',
  iges: 'CAD files need converting first. Export STL or GLB.', f3d: 'For Fusion, export STL or 3MF.', sldprt: 'For SolidWorks, export STL or 3MF.',
  '3dm': 'For Rhino, export OBJ or GLB.', rar: 'Please use a .zip instead.', '7z': 'Please use a .zip instead.',
};

async function openZips(files: File[]): Promise<File[]> {
  const out: File[] = [];
  for (const f of files) {
    if (extOf(f.name) !== 'zip') { out.push(f); continue; }
    const { unzipSync } = await import('three/addons/libs/fflate.module.js') as unknown as { unzipSync: (d: Uint8Array, o: { filter: (f: { name: string; originalSize: number }) => boolean }) => Record<string, Uint8Array> };
    let total = 0;
    const got = unzipSync(new Uint8Array(await f.arrayBuffer()), {
      filter: (e) => {
        if (e.name.endsWith('/') || /(^|\/)(__MACOSX|\.)/.test(e.name)) return false;
        total += e.originalSize;
        if (total > MAX_UNZIPPED) throw new Error('That zip is too big once opened. Try a smaller one.');
        return true;
      },
    });
    for (const [name, data] of Object.entries(got)) out.push(new File([data as Uint8Array<ArrayBuffer>], name.split('/').pop()!));
  }
  return out;
}

/** The file to show, when several arrive together: a model first, then the biggest picture. */
function pickMain(files: File[]): File {
  for (const list of [MODELS, MEDIA]) {
    const hits = files.filter((f) => list.includes(extOf(f.name))).sort((a, b) => list.indexOf(extOf(a.name)) - list.indexOf(extOf(b.name)) || b.size - a.size);
    if (list === MEDIA) hits.sort((a, b) => b.size - a.size);
    if (hits[0]) return hits[0];
  }
  const ext = extOf(files[0]?.name ?? '');
  throw new Error(`${INSTEAD[ext] ?? `.${ext} files are not supported.`} Works with Blender, GLB, FBX, OBJ, STL, USDZ and most other 3D formats, plus pictures and videos.`);
}

/** Lets loaders find textures and parts among the files that came along. Nothing is fetched from the web. */
function companions(files: File[]) {
  const urls = new Map<string, string>();
  const missing = new Set<string>();
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((u) => {
    if (/^(data|blob):/.test(u)) return u;
    // libraries ask for their own decoders by full address
    if (u.startsWith(location.origin) && /draco|basis/i.test(u)) return u;
    const name = baseOf(u);
    const f = files.find((x) => x.name.toLowerCase() === name);
    if (!f) { missing.add(name); return 'data:application/octet-stream;base64,'; }
    let b = urls.get(name);
    if (!b) { b = URL.createObjectURL(f); urls.set(name, b); }
    return b;
  });
  let open = 0;
  const start = manager.itemStart.bind(manager), end = manager.itemEnd.bind(manager);
  manager.itemStart = (u) => { open++; start(u); };
  manager.itemEnd = (u) => { open--; end(u); };
  const settled = async () => { for (let i = 0; i < 160 && open > 0; i++) await new Promise((r) => setTimeout(r, 50)); };
  return { manager, missing, settled, release: () => urls.forEach((u) => URL.revokeObjectURL(u)) };
}

const zUp = <T extends THREE.Object3D>(o: T): THREE.Object3D => { const g = new THREE.Group(); g.rotation.x = -Math.PI / 2; g.add(o); return g; };
const paint = (o: THREE.Object3D) => { o.traverse((m) => { if ((m as THREE.Mesh).isMesh) (m as THREE.Mesh).material = mat(); }); return o; };

export async function loadFiles(input: File[], depth: number): Promise<Subject> {
  if (input.reduce((n, f) => n + f.size, 0) > MAX_BYTES) throw new Error('That is over 200 MB. Try a smaller file.');
  const files = await openZips(input);
  const main = pickMain(files);
  const ext = extOf(main.name);
  if (MODELS.includes(ext)) {
    const c = companions(files);
    try {
      const s = await loadModel(main, ext, files, c);
      await c.settled();
      const lost = [...c.missing].filter((n) => /\.\w{2,5}$/.test(n));
      if (lost.length) s.note = `${s.note ? s.note + ' ' : ''}Missing ${lost.slice(0, 2).join(', ')}${lost.length > 2 ? ` and ${lost.length - 2} more` : ''}. To include them, select all the files together or use a zip.`;
      return s;
    } finally { setTimeout(c.release, 10_000); }
  }
  return loadMedia(main, ext, depth);
}

async function loadModel(file: File, ext: string, files: File[], c: ReturnType<typeof companions>): Promise<Subject> {
  const m = c.manager;
  const buf = () => file.arrayBuffer();
  switch (ext) {
    case 'blend': {
      const { loadBlend } = await import('./blend');
      const { root, note } = await loadBlend(await buf());
      return { ...model(root, []), note };
    }
    case 'glb': case 'gltf': {
      const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] = await Promise.all([
        import('three/addons/loaders/GLTFLoader.js'), import('three/addons/loaders/DRACOLoader.js'), import('three/addons/libs/meshopt_decoder.module.js'),
      ]);
      const draco = new DRACOLoader();
      const loader = new GLTFLoader(m).setMeshoptDecoder(MeshoptDecoder).setDRACOLoader(draco);
      try {
        const g = await loader.parseAsync(await buf(), '');
        return model(g.scene, g.animations);
      } catch (e) {
        const bin = [...c.missing].find((n) => n.endsWith('.bin'));
        throw bin ? new Error(`This .gltf also needs ${bin}. Select them together, or use a zip or a .glb.`) : e;
      } finally { draco.dispose(); }
    }
    case 'fbx': {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      const o = new FBXLoader(m).parse(await buf(), '');
      return model(o, o.animations);
    }
    case 'obj': {
      const text = await file.text();
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      const loader = new OBJLoader(m);
      const want = /^mtllib\s+(.+)$/m.exec(text)?.[1].trim();
      const mtl = files.find((f) => extOf(f.name) === 'mtl' && (!want || f.name.toLowerCase() === baseOf(want))) ?? files.find((f) => extOf(f.name) === 'mtl');
      if (mtl) {
        const { MTLLoader } = await import('three/addons/loaders/MTLLoader.js');
        const lib = new MTLLoader(m).parse(await mtl.text(), '');
        lib.preload();
        loader.setMaterials(lib);
      }
      const o = loader.parse(text);
      return model(mtl ? o : paint(o), []);
    }
    case 'stl': case 'ply': case 'drc': {
      let geo: THREE.BufferGeometry;
      if (ext === 'stl') geo = new (await import('three/addons/loaders/STLLoader.js')).STLLoader().parse(await buf());
      else if (ext === 'ply') geo = new (await import('three/addons/loaders/PLYLoader.js')).PLYLoader().parse(await buf());
      else {
        const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
        const d = new DRACOLoader();
        const data = await buf();
        try { geo = await new Promise<THREE.BufferGeometry>((ok, no) => (d as unknown as { parse: (b: ArrayBuffer, ok: (g: THREE.BufferGeometry) => void, no: (e: unknown) => void) => void }).parse(data, ok, no)); } finally { d.dispose(); }
      }
      if (ext === 'ply' && !geo.index) throw new Error('This PLY only has points. It needs faces too.');
      if (!geo.attributes.normal) geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat(0xffffff, { vertexColors: !!geo.attributes.color && ext === 'ply' }));
      return model(ext === 'stl' ? zUp(mesh) : mesh, []); // STL files are usually Z-up
    }
    case 'dae': {
      const { ColladaLoader } = await import('three/addons/loaders/ColladaLoader.js');
      const r = new ColladaLoader(m).parse(await file.text(), '');
      if (!r) throw new Error('This Collada file could not be read.');
      return model(r.scene, r.scene.animations ?? []);
    }
    case 'usdz': case 'usdc': case 'usda': case 'usd': {
      const { USDLoader } = await import('three/addons/loaders/USDLoader.js');
      const g = new USDLoader(m).parse(ext === 'usda' ? await file.text() : await buf()) as THREE.Group;
      return model(g, g.animations ?? []);
    }
    case '3mf': return model(zUp(new (await import('three/addons/loaders/3MFLoader.js')).ThreeMFLoader(m).parse(await buf())), []);
    case 'amf': return model(zUp(new (await import('three/addons/loaders/AMFLoader.js')).AMFLoader(m).parse(await buf())), []);
    case '3ds': return model(zUp(new (await import('three/addons/loaders/TDSLoader.js')).TDSLoader(m).parse(await buf(), '')), []);
    case 'wrl': return model(new (await import('three/addons/loaders/VRMLLoader.js')).VRMLLoader(m).parse(await file.text(), ''), []);
    case 'kmz': return model(new (await import('three/addons/loaders/KMZLoader.js')).KMZLoader(m).parse(await buf()).scene, []);
    case 'lwo': {
      const r = new (await import('three/addons/loaders/LWOLoader.js')).LWOLoader(m).parse(await buf(), '', file.name.replace(/\.lwo$/i, '')) as unknown as { meshes: THREE.Object3D[] };
      return model(new THREE.Group().add(...r.meshes), []);
    }
    case 'vox': {
      const { VOXLoader, buildMesh } = await import('three/addons/loaders/VOXLoader.js') as unknown as { VOXLoader: new (m: THREE.LoadingManager) => { parse(b: ArrayBuffer): { scene?: THREE.Object3D | null; chunks?: unknown[] } | undefined }; buildMesh: (c: unknown) => THREE.Object3D };
      const r = new VOXLoader(m).parse(await buf());
      const scene = r?.scene ?? (r?.chunks?.length ? new THREE.Group().add(...r.chunks.map(buildMesh)) : null);
      if (!scene) throw new Error('This VOX file could not be read.');
      return model(scene, []);
    }
    default: throw new Error(`.${ext} files are not supported.`);
  }
}

async function loadMedia(file: File, ext: string, depth: number): Promise<Subject> {
  const url = URL.createObjectURL(file);
  let keep = false;
  try {
    switch (ext) {
      case 'svg': {
        const u = await svgUrl(file);
        try { const img = await loadImage(u); return makePicture(img, img.naturalWidth, img.naturalHeight, depth); } finally { URL.revokeObjectURL(u); }
      }
      case 'gif': return await makeGif(file);
      case 'mp4': case 'webm': case 'mov': {
        keep = true;
        const s = await makeVideo(url);
        const d = s.dispose;
        s.dispose = () => { d?.(); URL.revokeObjectURL(url); };
        return s;
      }
      default: {
        const img = await loadImage(url);
        return makePicture(img, img.naturalWidth, img.naturalHeight, depth);
      }
    }
  } finally { if (!keep) URL.revokeObjectURL(url); }
}

function model(o: THREE.Object3D, clips: THREE.AnimationClip[]): Subject {
  let meshes = 0;
  o.traverse((n) => {
    const m = n as THREE.Mesh;
    if ((n as THREE.Light).isLight) n.visible = false;
    if (!m.isMesh) return;
    meshes++;
    m.frustumCulled = false;
    if (!m.geometry.attributes.normal) m.geometry.computeVertexNormals();
    for (const mm of Array.isArray(m.material) ? m.material : [m.material]) {
      mm.side = THREE.DoubleSide;
      // shiny metal goes black without a surrounding scene to reflect
      const std = mm as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) { std.metalness = Math.min(std.metalness, 0.15); std.metalnessMap = null; std.roughness = Math.max(std.roughness, 0.6); }
    }
  });
  if (!meshes) throw new Error('This file has no 3D surfaces in it.');
  const usable = clips.filter((c) => c.duration > 0.01);
  return { object: normalise(o, usable), clips: usable, flat: false };
}

export function disposeSubject(s: Subject) {
  s.dispose?.();
  s.object.traverse((n) => {
    const m = n as THREE.Mesh;
    m.geometry?.dispose?.();
    if (!m.material) return;
    for (const mm of Array.isArray(m.material) ? m.material : [m.material]) {
      for (const v of Object.values(mm)) if ((v as THREE.Texture)?.isTexture) (v as THREE.Texture).dispose();
      mm.dispose();
    }
  });
}
