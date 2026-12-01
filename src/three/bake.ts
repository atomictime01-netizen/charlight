import * as THREE from 'three';
import type { Subject } from './objects';

/** A light copy of an object that a small program can draw without any libraries. */
export interface Baked {
  verts: number;
  frames: number;
  /** frames * verts * 3, in units of 1/8192 */
  pos: Int16Array;
  tris: Uint16Array;
  /** sRGB colour per triangle, or null when the whole object is one colour */
  faceColor: Uint8Array | null;
  flatColor: [number, number, number];
  /** 0..65535 per vertex, only with a picture */
  uv: Uint16Array | null;
  tex: { w: number; h: number; frames: number; channels: 1 | 3; data: Uint8Array; seconds: number } | null;
  clipSeconds: number;
  reach: number;
  tall: number;
}
export const POS_SCALE = 8192;

interface BakeOptions {
  colour: boolean;
  /** puts the object in its pose at 0..1 of its own animation */
  poseAt: (f: number) => void;
  clipSeconds: number;
  /** removes the spin group's own transform */
  inverse: () => THREE.Matrix4;
  budget?: number;
}

type Pixels = { w: number; h: number; d: Uint8ClampedArray };
function readTexture(t: THREE.Texture | null | undefined, max = 1024): Pixels | null {
  const img = t?.image as (CanvasImageSource & { width?: number; height?: number; videoWidth?: number; videoHeight?: number }) | undefined;
  if (!img) return null;
  const iw = img.videoWidth || (img.width as number), ih = img.videoHeight || (img.height as number);
  if (!iw || !ih) return null;
  const k = Math.min(1, max / Math.max(iw, ih));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(iw * k)); c.height = Math.max(1, Math.round(ih * k));
  const x = c.getContext('2d', { willReadFrequently: true })!;
  try {
    x.drawImage(img, 0, 0, c.width, c.height);
    return { w: c.width, h: c.height, d: x.getImageData(0, 0, c.width, c.height).data };
  } catch { return null; }
}

export async function bake(s: Subject, o: BakeOptions): Promise<Baked> {
  const budget = o.budget ?? (s.flat ? 900 : o.clipSeconds > 0 ? 4000 : 7500);
  interface Part { mesh: THREE.Mesh; start: number }
  const parts: Part[] = [];
  const meshes: THREE.Mesh[] = [];
  s.object.traverseVisible((n) => { if ((n as THREE.Mesh).isMesh && (n as THREE.Mesh).geometry?.attributes?.position) meshes.push(n as THREE.Mesh); });
  o.poseAt(0);
  s.object.updateWorldMatrix(true, true);
  const total = meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0);
  if (!total) throw new Error('Nothing to draw yet.');

  // one big vertex list, remembering where each vertex came from
  const P = new Float32Array(total * 3), owner = new Uint32Array(total), local = new Uint32Array(total);
  const index: number[] = [], triMat: THREE.Material[] = [], triMesh: number[] = [];
  const v = new THREE.Vector3(), inv = o.inverse();
  let at = 0;
  let triCount = 0;
  meshes.forEach((m, mi) => {
    const g = m.geometry, pos = g.attributes.position;
    parts.push({ mesh: m, start: at });
    const flip = m.matrixWorld.determinant() < 0;
    for (let i = 0; i < pos.count; i++) {
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).applyMatrix4(inv).toArray(P, (at + i) * 3);
      owner[at + i] = mi; local[at + i] = i;
    }
    const n = g.index ? g.index.count : pos.count;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const groups = g.groups.length && Array.isArray(m.material) ? g.groups : [{ start: 0, count: n, materialIndex: 0 }];
    for (const gr of groups) {
      const mt = mats[gr.materialIndex ?? 0] ?? mats[0];
      if (!mt || mt.visible === false) continue;
      const end = Math.min(n, gr.start + gr.count);
      for (let k = gr.start; k + 2 < end; k += 3) {
        const a = g.index ? g.index.getX(k) : k, b = g.index ? g.index.getX(k + 1) : k + 1, c = g.index ? g.index.getX(k + 2) : k + 2;
        index.push(at + a, at + (flip ? c : b), at + (flip ? b : c));
        triMat.push(mt); triMesh.push(mi); triCount++;
      }
    }
    at += pos.count;
  });
  if (!triCount) throw new Error('Nothing to draw yet.');

  // join vertices: by place and direction when small, by place alone when it has to shrink
  const shrink = triCount > budget;
  const joinUv = s.flat;
  const n = new THREE.Vector3(), nm = new THREE.Matrix3();
  const keys = new Map<string, number>();
  const join = new Uint32Array(total);
  meshes.forEach((m, mi) => {
    nm.getNormalMatrix(m.matrixWorld);
    const na = m.geometry.attributes.normal, uv = m.geometry.attributes.uv, start = parts[mi].start;
    const faceted = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
    for (let i = 0, c = m.geometry.attributes.position.count; i < c; i++) {
      const g = start + i;
      let k = `${Math.round(P[g * 3] * 1e4)},${Math.round(P[g * 3 + 1] * 1e4)},${Math.round(P[g * 3 + 2] * 1e4)}`;
      if (m instanceof THREE.SkinnedMesh || m.morphTargetInfluences) k += `|${mi}`; // moving parts must not be glued together
      if (!shrink) {
        if (faceted?.flatShading) k += `#${g}`;
        else if (na) { n.fromBufferAttribute(na, i).applyMatrix3(nm).normalize(); k += `|${Math.round(n.x * 20)},${Math.round(n.y * 20)},${Math.round(n.z * 20)}`; }
      }
      if (joinUv && uv) k += `|${Math.round(uv.getX(i) * 4096)},${Math.round(uv.getY(i) * 4096)}`;
      const hit = keys.get(k);
      if (hit === undefined) { keys.set(k, g); join[g] = g; } else join[g] = hit;
    }
  });
  let idx: Uint32Array = Uint32Array.from(index, (i) => join[i]);

  // remember the colour of every original triangle by its middle, for after the shrink
  const color = triangleColours(meshes, parts, index, triMat, triMesh);
  if (shrink) {
    const { MeshoptSimplifier } = await import('three/addons/libs/meshopt_simplifier.module.js');
    await MeshoptSimplifier.ready;
    const target = budget * 3;
    let out = MeshoptSimplifier.simplify(idx, P, 3, target, 1, ['Prune'])[0];
    if (out.length > target * 1.25) out = MeshoptSimplifier.simplifySloppy(idx, P, 3, null, target, 1)[0];
    if (out.length < 12) out = idx.slice(0, target);
    idx = out;
  }
  const tc = idx.length / 3;
  let faceColor: Uint8Array | null = null;
  let flatColor: [number, number, number] = [color[0], color[1], color[2]];
  if (!s.flat) {
    let uniform = true;
    for (let i = 3; i < color.length && uniform; i++) if (Math.abs(color[i] - color[i % 3]) > 2) uniform = false;
    if (!uniform) {
      faceColor = new Uint8Array(tc * 3);
      if (!shrink) faceColor.set(color);
      else nearestColours(P, index, color, idx, faceColor);
    }
  }

  // drop unused vertices; after a shrink, split hard edges again
  const order: number[] = [];
  const slot = new Map<string, number>();
  const tris = new Uint16Array(idx.length);
  const crease = shrink && !s.flat ? creaseGroups(P, idx) : null;
  for (let i = 0; i < idx.length; i++) {
    const k = crease ? `${idx[i]}:${crease[i]}` : `${idx[i]}`;
    let t = slot.get(k);
    if (t === undefined) { t = order.length; slot.set(k, t); order.push(idx[i]); }
    if (t > 65535) throw new Error('This object is too complex for a code file.');
    tris[i] = t;
  }

  const frames = o.clipSeconds > 0 ? Math.min(20, Math.max(8, Math.round(o.clipSeconds * 12))) : 1;
  const pos = new Int16Array(frames * order.length * 3);
  for (let f = 0; f < frames; f++) {
    if (frames > 1) { o.poseAt(f / frames); s.object.updateWorldMatrix(true, true); }
    const iv = o.inverse();
    order.forEach((g, i) => {
      const m = meshes[owner[g]];
      m.getVertexPosition(local[g], v).applyMatrix4(m.matrixWorld).applyMatrix4(iv);
      for (let c = 0; c < 3; c++) pos[(f * order.length + i) * 3 + c] = Math.max(-32767, Math.min(32767, Math.round(v.getComponent(c) * POS_SCALE)));
    });
  }

  let uv: Uint16Array | null = null;
  let tex: Baked['tex'] = null;
  if (s.flat) {
    uv = new Uint16Array(order.length * 2);
    order.forEach((g, i) => {
      const a = meshes[owner[g]].geometry.attributes.uv;
      uv![i * 2] = Math.round(a.getX(local[g]) * 65535); uv![i * 2 + 1] = Math.round((1 - a.getY(local[g])) * 65535);
    });
    tex = await bakePicture(s, meshes[0], o.colour);
  }
  const u = s.object.userData as { reach: number; tall: number };
  return { verts: order.length, frames, pos, tris, faceColor, flatColor, uv, tex, clipSeconds: o.clipSeconds, reach: u.reach, tall: u.tall };
}

async function bakePicture(s: Subject, m: THREE.Mesh, colour: boolean): Promise<Baked['tex']> {
  const map = (m.material as THREE.MeshBasicMaterial).map;
  const len = s.mediaLength ?? 0;
  const frames = s.seek && len > 0 ? Math.min(40, Math.max(2, Math.round(len * 8))) : 1;
  const channels = colour ? 3 : 1;
  let w = 0, h = 0;
  let data = new Uint8Array(0);
  for (let f = 0; f < frames; f++) {
    if (frames > 1) await s.seek!((f / frames) * len);
    const p = readTexture(map, frames > 1 ? 96 : 160);
    if (!p) throw new Error('The picture could not be read.');
    if (!w) { w = p.w; h = p.h; data = new Uint8Array(frames * w * h * channels); }
    for (let i = 0, j = f * w * h * channels; i < w * h; i++) {
      const r = p.d[i * 4], g = p.d[i * 4 + 1], b = p.d[i * 4 + 2];
      if (colour) { data[j++] = r; data[j++] = g; data[j++] = b; } else data[j++] = Math.round(r * 0.2126 + g * 0.7152 + b * 0.0722);
    }
  }
  return { w, h, frames, channels, data, seconds: len };
}

function triangleColours(meshes: THREE.Mesh[], parts: { start: number }[], index: number[], triMat: THREE.Material[], triMesh: number[]): Uint8Array {
  const out = new Uint8Array(index.length);
  const pix = new Map<THREE.Texture, Pixels | null>();
  const c = new THREE.Color(), t = new THREE.Color(), uv = new THREE.Vector2(), vc = new THREE.Color();
  for (let i = 0; i < triMat.length; i++) {
    const mt = triMat[i] as THREE.MeshStandardMaterial, m = meshes[triMesh[i]], start = parts[triMesh[i]].start, g = m.geometry;
    c.copy(mt.color ?? t.set(0xffffff));
    if (mt.vertexColors && g.attributes.color) {
      t.setRGB(0, 0, 0);
      for (let k = 0; k < 3; k++) { vc.fromBufferAttribute(g.attributes.color as THREE.BufferAttribute, index[i * 3 + k] - start); t.add(vc); }
      c.multiply(t.multiplyScalar(1 / 3));
    }
    if (mt.map && g.attributes.uv) {
      let p = pix.get(mt.map);
      if (p === undefined) { p = readTexture(mt.map); pix.set(mt.map, p); }
      if (p) {
        uv.set(0, 0);
        for (let k = 0; k < 3; k++) { const j = index[i * 3 + k] - start; uv.x += g.attributes.uv.getX(j) / 3; uv.y += g.attributes.uv.getY(j) / 3; }
        mt.map.updateMatrix();
        uv.applyMatrix3(mt.map.matrix);
        const fx = uv.x - Math.floor(uv.x), fy = uv.y - Math.floor(uv.y);
        const px = Math.min(p.w - 1, Math.floor(fx * p.w)), py = Math.min(p.h - 1, Math.floor((mt.map.flipY ? 1 - fy : fy) * p.h));
        const j = (py * p.w + px) * 4;
        c.multiply(t.setRGB(p.d[j] / 255, p.d[j + 1] / 255, p.d[j + 2] / 255, THREE.SRGBColorSpace));
      }
    }
    if (mt.isMeshStandardMaterial) { c.r += 0.02; c.g += 0.02; c.b += 0.02; } // the faint white sheen every surface has
    c.r = Math.min(1, c.r); c.g = Math.min(1, c.g); c.b = Math.min(1, c.b);
    const s = c.getHex(THREE.SRGBColorSpace);
    out[i * 3] = (s >> 16) & 255; out[i * 3 + 1] = (s >> 8) & 255; out[i * 3 + 2] = s & 255;
  }
  return out;
}

/** After shrinking, each new triangle takes the colour of the closest old one. */
function nearestColours(P: Float32Array, from: number[], color: Uint8Array, to: Uint32Array, out: Uint8Array) {
  const mid = (a: ArrayLike<number>, t: number, c: number) => (P[a[t * 3] * 3 + c] + P[a[t * 3 + 1] * 3 + c] + P[a[t * 3 + 2] * 3 + c]) / 3;
  const cell = 0.09, grid = new Map<number, number[]>();
  const hash = (x: number, y: number, z: number) => ((x + 64) * 128 + (y + 64)) * 128 + (z + 64);
  const n = from.length / 3;
  for (let t = 0; t < n; t++) {
    const k = hash(Math.floor(mid(from, t, 0) / cell), Math.floor(mid(from, t, 1) / cell), Math.floor(mid(from, t, 2) / cell));
    const l = grid.get(k);
    if (l) { if (l.length < 400) l.push(t); } else grid.set(k, [t]);
  }
  for (let t = 0; t < to.length / 3; t++) {
    const x = mid(to, t, 0), y = mid(to, t, 1), z = mid(to, t, 2);
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
    let best = 0, bd = Infinity;
    for (let r = 0; r <= 3 && bd === Infinity; r++)
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (let k = -r; k <= r; k++)
        for (const s of grid.get(hash(cx + i, cy + j, cz + k)) ?? []) {
          const d = (mid(from, s, 0) - x) ** 2 + (mid(from, s, 1) - y) ** 2 + (mid(from, s, 2) - z) ** 2;
          if (d < bd) { bd = d; best = s; }
        }
    for (let c = 0; c < 3; c++) out[t * 3 + c] = color[best * 3 + c];
  }
}

/** For each corner, which smooth patch around its vertex it belongs to. */
function creaseGroups(P: Float32Array, idx: Uint32Array): Uint8Array {
  const tc = idx.length / 3, N = new Float32Array(tc * 3), out = new Uint8Array(idx.length);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < tc; t++) {
    a.fromArray(P, idx[t * 3] * 3); b.fromArray(P, idx[t * 3 + 1] * 3).sub(a); c.fromArray(P, idx[t * 3 + 2] * 3).sub(a);
    b.cross(c).normalize().toArray(N, t * 3);
  }
  const groups = new Map<number, number[]>(); // vertex -> first triangle of each patch
  for (let i = 0; i < idx.length; i++) {
    const t = (i / 3) | 0, l = groups.get(idx[i]) ?? [];
    let g = l.findIndex((u) => N[u * 3] * N[t * 3] + N[u * 3 + 1] * N[t * 3 + 1] + N[u * 3 + 2] * N[t * 3 + 2] > 0.6);
    if (g < 0) { g = l.length; l.push(t); groups.set(idx[i], l); }
    out[i] = Math.min(255, g);
  }
  return out;
}
