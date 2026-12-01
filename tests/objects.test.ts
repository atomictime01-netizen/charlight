import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { makeCode, type Lang, type Scene } from '../src/codegen';
import { DEFAULTS, FRAMES, decode, encode, evenSize, fitCols, sizeOf } from '../src/state';
import { loadBlend, Rec } from '../src/three/blend';
import { mirrorPoly, solidifyPoly, subdivide, type Poly } from '../src/three/polymesh';

const file = (n: string) => { const b = readFileSync(`tests/fixtures/${n}`); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const truth = JSON.parse(readFileSync('tests/fixtures/truth.json', 'utf8')) as Record<string, { lo: number[]; hi: number[]; area: number; tris: number }>;

function measure(root: THREE.Object3D) {
  root.rotation.x = 0;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3(), p = [0, 1, 2].map(() => new THREE.Vector3());
  let area = 0, tris = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const a = m.geometry.attributes.position;
    for (let i = 0; i < a.count; i += 3) {
      p.forEach((v, k) => box.expandByPoint(v.fromBufferAttribute(a, i + k).applyMatrix4(m.matrixWorld)));
      area += p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0])).length() / 2;
      tris++;
    }
  });
  return { lo: box.min.toArray(), hi: box.max.toArray(), area, tris };
}

describe('Blender files, checked against what Blender itself measured', () => {
  const check = async (n: string) => {
    const got = measure((await loadBlend(file(`${n}.blend`))).root), want = truth[n];
    for (let i = 0; i < 3; i++) { expect(got.lo[i]).toBeCloseTo(want.lo[i], 2); expect(got.hi[i]).toBeCloseTo(want.hi[i], 2); }
    expect(got.area / want.area).toBeCloseTo(1, 2);
    expect(got.tris).toBe(want.tris);
  };
  it.each(Object.keys(truth))('%s', check);
  it('places objects correctly without a saved matrix, as in Blender 5', async () => {
    const nums = Rec.prototype.nums;
    Rec.prototype.nums = function (n, f) { return Array.isArray(n) && n[0] === 'obmat' ? [] : nums.call(this, n, f); };
    try { await check('3.6_transforms'); } finally { Rec.prototype.nums = nums; }
  });
  it('refuses damaged files', async () => {
    const b = file('2.93_mods.blend');
    for (const n of [5, 14, 4000, b.byteLength >> 1]) await expect(loadBlend(b.slice(0, n))).rejects.toThrow();
  });
});

describe('modelling steps', () => {
  const cube: Poly = {
    pos: [-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1],
    faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]],
    mat: [0, 0, 0, 0, 0, 0], smooth: [true, true, true, true, true, true], angle: Math.PI,
  };
  it('subdivides a cube into 24 faces and 26 points', () => {
    const s = subdivide(cube, false);
    expect(s.faces).toHaveLength(24); expect(s.pos).toHaveLength(26 * 3);
    expect(s.pos[0]).toBeCloseTo(-5 / 9); // the known Catmull-Clark corner
    expect(subdivide(cube, true).pos[0]).toBe(-1);
  });
  it('mirrors and joins points on the plane', () => {
    const half: Poly = { pos: [0, 0, 0, 1, 0, 0, 0, 1, 0], faces: [[0, 1, 2]], mat: [0], smooth: [false], angle: Math.PI };
    const m = mirrorPoly(half, 0, 0.001, null);
    expect(m.pos).toHaveLength(4 * 3); expect(m.faces).toHaveLength(2);
  });
  it('closes the rim when thickening', () => {
    const quad: Poly = { pos: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], faces: [[0, 1, 2, 3]], mat: [0], smooth: [false], angle: Math.PI };
    expect(solidifyPoly(quad, 0.2, -1).faces).toHaveLength(6);
  });
});

describe('code files', () => {
  const scene = (o: Partial<typeof DEFAULTS.anim> = {}): Scene => ({
    a: { ...structuredClone(DEFAULTS.anim), ...o }, range: [0.1, 0.9], ramp: [...'.:"\\?#é'], code: 'a "b" \\ 😀 ok', title: 'My */ model "v2".blend',
    baked: { verts: 3, frames: 1, pos: new Int16Array(9).fill(5), tris: new Uint16Array([0, 1, 2]), faceColor: null, flatColor: [1, 2, 3], uv: null, tex: null, clipSeconds: 0, reach: 1, tall: 1 },
  });
  it.each(['python', 'javascript', 'c'] as Lang[])('%s has no unfilled slots, a safe name and plain ASCII', async (l) => {
    for (const fill of ['ramp', 'code'] as const) {
      const f = await makeCode(l, scene({ fill })), all = f.head + f.data + f.tail;
      expect(all).not.toMatch(/@[A-Z0-9_]+@/);
      expect(all).not.toContain('undefined');
      expect(f.name).toMatch(/^my_model_v2\.(py|mjs|c)$/);
      expect([...all].every((c) => c.charCodeAt(0) < 127)).toBe(true);
    }
  });
});

describe('frames', () => {
  it('has unique keys and even sizes inside the limits', () => {
    expect(new Set(FRAMES.map((f) => f[0])).size).toBe(FRAMES.length);
    for (const [k, , w, h] of FRAMES) for (const v of [w, h]) { expect(v, k).toBe(evenSize(v)); }
  });
  it('clamps typed sizes and keeps them even', () => {
    expect(sizeOf({ aspect: 'custom', w: 1001, h: 1 })).toEqual([1002, 240]);
    expect(sizeOf({ aspect: 'custom', w: 99999, h: 1080 })).toEqual([4096, 1080]);
  });
  it('limits characters only when a frame would be too heavy', () => {
    expect(fitCols(400, { aspect: '32:9', w: 0, h: 0 }, 0.6)).toBe(400);
    const c = { aspect: 'custom' as const, w: 240, h: 4096 };
    expect(fitCols(400, c, 0.6) ** 2 * (4096 / 240) * 0.6).toBeLessThanOrEqual(110_000);
  });
  it('survives a share link, and old links still open', () => {
    const s = structuredClone(DEFAULTS);
    Object.assign(s.anim, { aspect: 'custom', w: 2000, h: 900, cols: 333 });
    expect(decode(encode(s).hash)).toEqual(s);
    expect(decode(btoa('{"t":"clock","clock":{"aspect":"9:16"}}')).clock.aspect).toBe('9:16');
    expect(decode(btoa('{"t":"clock","clock":{"aspect":"custom","w":7,"h":1e9}}')).clock.w).toBe(1920);
  });
});
