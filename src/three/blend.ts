import * as THREE from 'three';
import { arrayPoly, limitSurface, mirrorPoly, polyToGeometry, solidifyPoly, subdivide, type Poly } from './polymesh';

// ---------------------------------------------------------------- file layer
interface Field { type: string; ptr: boolean; offset: number; count: number; size: number }
interface StructDef { name: string; size: number; fields: Map<string, Field> }
interface Block { code: string; at: number; len: number; old: bigint; sdna: number; count: number }

const td = new TextDecoder();

async function unpack(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf);
  if (b[0] === 0x1f && b[1] === 0x8b) {
    return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  if (b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd) {
    const { Decompress } = await import('fzstd');
    const parts: Uint8Array[] = [];
    const d = new Decompress((chunk) => { parts.push(chunk); });
    d.push(b, true);
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out.buffer;
  }
  return buf;
}

/** A .blend file carries a table describing every struct in it, so this reads any version by field name. */
export class BlendFile {
  readonly dv: DataView;
  readonly version: number;
  private le = true;
  private ptr = 8;
  blocks: Block[] = [];
  private byOld = new Map<bigint, Block>();
  structs: StructDef[] = [];
  private byName = new Map<string, StructDef>();
  private lens = new Map<string, number>();

  constructor(buf: ArrayBuffer) {
    this.dv = new DataView(buf);
    const head = td.decode(new Uint8Array(buf, 0, Math.min(17, buf.byteLength)));
    if (!head.startsWith('BLENDER')) throw new Error('This is not a Blender file.');
    let at: number, large = false;
    const modern = /^BLENDER(\d\d)-(\d\d)v(\d{4})/.exec(head);
    if (modern) {
      at = +modern[1]; this.version = +modern[3]; large = true;
    } else {
      this.ptr = head[7] === '_' ? 4 : 8; this.le = head[8] === 'v'; this.version = +head.slice(9, 12); at = 12;
    }
    const total = buf.byteLength;
    while (at + 20 <= total) {
      const code = td.decode(new Uint8Array(buf, at, 4)).replace(/\0+$/, '');
      let b: Block, hs: number;
      if (large) {
        b = { code, sdna: this.i32(at + 4), old: this.u64(at + 8), len: Number(this.dv.getBigInt64(at + 16, this.le)), count: Number(this.dv.getBigInt64(at + 24, this.le)), at: at + 32 };
        hs = 32;
      } else if (this.ptr === 8) {
        b = { code, len: this.i32(at + 4), old: this.u64(at + 8), sdna: this.i32(at + 16), count: this.i32(at + 20), at: at + 24 };
        hs = 24;
      } else {
        b = { code, len: this.i32(at + 4), old: BigInt(this.dv.getUint32(at + 8, this.le)), sdna: this.i32(at + 12), count: this.i32(at + 16), at: at + 20 };
        hs = 20;
      }
      if (code === 'ENDB') break;
      if (b.len < 0 || b.at + b.len > total) throw new Error('This Blender file is cut short or damaged.');
      this.blocks.push(b);
      if (b.old) this.byOld.set(b.old, b);
      at += hs + b.len;
    }
    const dna = this.blocks.find((b) => b.code === 'DNA1');
    if (!dna) throw new Error('This Blender file is cut short or damaged.');
    this.readDna(dna.at);
  }

  private i32(o: number) { return this.dv.getInt32(o, this.le); }
  private u64(o: number) { return this.dv.getBigUint64(o, this.le); }

  private readDna(start: number) {
    let o = start + 4; // "SDNA"
    const align = () => { o = start + ((o - start + 3) & ~3); };
    const strings = () => {
      o += 4; // tag
      const n = this.i32(o); o += 4;
      const out: string[] = [];
      const bytes = new Uint8Array(this.dv.buffer);
      for (let i = 0; i < n; i++) { let e = o; while (bytes[e]) e++; out.push(td.decode(bytes.subarray(o, e))); o = e + 1; }
      align();
      return out;
    };
    const names = strings(), types = strings();
    o += 4;
    const lens = types.map(() => { const v = this.dv.getUint16(o, this.le); o += 2; return v; });
    align();
    types.forEach((t, i) => this.lens.set(t, lens[i]));
    o += 4;
    const n = this.i32(o); o += 4;
    for (let i = 0; i < n; i++) {
      const t = this.dv.getUint16(o, this.le), nf = this.dv.getUint16(o + 2, this.le); o += 4;
      const fields = new Map<string, Field>();
      let off = 0;
      for (let k = 0; k < nf; k++) {
        const ft = types[this.dv.getUint16(o, this.le)], full = names[this.dv.getUint16(o + 2, this.le)]; o += 4;
        const ptr = full.startsWith('*') || full.startsWith('(*');
        const count = [...full.matchAll(/\[(\d+)\]/g)].reduce((p, m) => p * +m[1], 1);
        const size = ptr ? this.ptr : this.lens.get(ft) ?? 0;
        fields.set(full.replace(/^[(*]+/, '').replace(/[)[].*$/, ''), { type: ft, ptr, offset: off, count, size });
        off += size * count;
      }
      const def = { name: types[t], size: lens[t], fields };
      this.structs.push(def);
      this.byName.set(types[t], def);
    }
  }

  block(p: bigint) { return p ? this.byOld.get(p) : undefined; }
  /** A struct at a pointer, typed by its own block. */
  deref(p: bigint, as?: string): Rec | null {
    const b = this.block(p);
    if (!b) return null;
    const def = as ? this.byName.get(as) : this.structs[b.sdna];
    return def ? new Rec(this, def, b.at) : null;
  }
  all(code: string): Rec[] {
    return this.blocks.filter((b) => b.code === code && this.structs[b.sdna]).map((b) => new Rec(this, this.structs[b.sdna], b.at));
  }
  struct(name: string) { return this.byName.get(name); }
  pointer(o: number): bigint { return this.ptr === 8 ? this.u64(o) : BigInt(this.dv.getUint32(o, this.le)); }
  pointers(p: bigint, n: number): bigint[] {
    const b = this.block(p);
    if (!b) return [];
    return Array.from({ length: Math.min(n, Math.floor(b.len / this.ptr)) }, (_, i) => this.pointer(b.at + i * this.ptr));
  }
  floats(p: bigint, n: number): Float32Array | null {
    const b = this.block(p);
    if (!b || b.len < n * 4) return null;
    return Float32Array.from({ length: n }, (_, i) => this.dv.getFloat32(b.at + i * 4, this.le));
  }
  ints(p: bigint, n: number): Int32Array | null {
    const b = this.block(p);
    if (!b || b.len < n * 4) return null;
    return Int32Array.from({ length: n }, (_, i) => this.i32(b.at + i * 4));
  }
  bytes(p: bigint, n: number): Uint8Array | null {
    const b = this.block(p);
    return b && b.len >= n ? new Uint8Array(this.dv.buffer, b.at, n) : null;
  }
  cstring(p: bigint): string {
    const b = this.block(p);
    return b ? td.decode(new Uint8Array(this.dv.buffer, b.at, b.len)).split('\0')[0] : '';
  }
  read(type: string, o: number): number {
    switch (type) {
      case 'float': return this.dv.getFloat32(o, this.le);
      case 'double': return this.dv.getFloat64(o, this.le);
      case 'int': case 'int32_t': return this.i32(o);
      case 'uint32_t': return this.dv.getUint32(o, this.le);
      case 'short': case 'int16_t': return this.dv.getInt16(o, this.le);
      case 'ushort': case 'uint16_t': return this.dv.getUint16(o, this.le);
      case 'int64_t': return Number(this.dv.getBigInt64(o, this.le));
      case 'uint64_t': return Number(this.u64(o));
      case 'int8_t': return this.dv.getInt8(o);
      default: return this.dv.getUint8(o); // char, uchar, uint8_t, bool
    }
  }
}

/** One struct instance. Missing fields read as a default, because every version renames a few. */
export class Rec {
  readonly f: BlendFile; readonly def: StructDef; readonly at: number;
  constructor(f: BlendFile, def: StructDef, at: number) { this.f = f; this.def = def; this.at = at; }
  has(n: string) { return this.def.fields.has(n); }
  private field(names: string | string[]) {
    for (const n of Array.isArray(names) ? names : [names]) { const x = this.def.fields.get(n); if (x) return x; }
    return undefined;
  }
  num(names: string | string[], fallback = 0): number {
    const x = this.field(names);
    return x && !x.ptr ? this.f.read(x.type, this.at + x.offset) : fallback;
  }
  nums(names: string | string[], fallback: number[] = []): number[] {
    const x = this.field(names);
    if (!x || x.ptr) return fallback;
    return Array.from({ length: x.count }, (_, i) => this.f.read(x.type, this.at + x.offset + i * x.size));
  }
  ptr(names: string | string[]): bigint {
    const x = this.field(names);
    return x && x.ptr ? this.f.pointer(this.at + x.offset) : 0n;
  }
  str(n: string): string {
    const x = this.field(n);
    if (!x || x.ptr) return '';
    return td.decode(new Uint8Array(this.f.dv.buffer, this.at + x.offset, x.count)).split('\0')[0];
  }
  sub(n: string): Rec | null {
    const x = this.field(n);
    const def = x && !x.ptr ? this.f.struct(x.type) : undefined;
    return x && def ? new Rec(this.f, def, this.at + x.offset) : null;
  }
  /** Walks a linked list stored in this struct. */
  *list(n: string, as?: string): Generator<Rec> {
    const lb = this.sub(n);
    const seen = new Set<bigint>();
    let p = lb?.ptr('first') ?? 0n;
    while (p && !seen.has(p)) {
      seen.add(p);
      const r = this.f.deref(p, as);
      if (!r) return;
      yield r;
      p = r.def.fields.has('next') ? r.ptr('next') : (r.sub('modifier')?.ptr('next') ?? 0n);
    }
  }
  /** Reads item i of an array of this struct type. */
  item(i: number): Rec { return new Rec(this.f, this.def, this.at + this.def.size * i); }
  get id() { return this.sub('id')?.str('name').slice(2) ?? ''; }
}

// ---------------------------------------------------------------- scene layer
const OB_MESH = 1;

/** Finds a named per-vertex / corner / face layer in any of the places Blender has kept it. */
interface Layer { p: bigint; single: boolean }
function layer(mesh: Rec, dataFields: string[], name: string): Layer | null {
  for (const df of dataFields) {
    const cd = mesh.sub(df);
    if (!cd) continue;
    const first = mesh.f.deref(cd.ptr('layers'), 'CustomDataLayer');
    if (!first) continue;
    for (let i = 0, n = cd.num('totlayer'); i < n; i++) {
      const l = first.item(i);
      if (l.str('name') === name) { const p = l.ptr('data'); if (p) return { p, single: false }; }
    }
  }
  const st = mesh.sub('attribute_storage');
  const n = st?.num('dna_attributes_num') ?? 0;
  const first = st && n ? mesh.f.deref(st.ptr('dna_attributes'), 'Attribute') : null;
  for (let i = 0; first && i < n; i++) {
    const at = first.item(i);
    if (mesh.f.cstring(at.ptr('name')) !== name) continue;
    const single = at.num('storage_type') === 1;
    const arr = mesh.f.deref(at.ptr('data'), single ? 'AttributeSingle' : 'AttributeArray');
    if (arr) return { p: arr.ptr('data'), single };
  }
  return null;
}
const layerInts = (f: BlendFile, l: Layer | null, n: number) =>
  !l ? null : l.single ? new Int32Array(n).fill(f.ints(l.p, 1)?.[0] ?? 0) : f.ints(l.p, n);
const layerBytes = (f: BlendFile, l: Layer | null, n: number) =>
  !l ? null : l.single ? new Uint8Array(n).fill(f.bytes(l.p, 1)?.[0] ?? 0) : f.bytes(l.p, n);

/** The base mesh: positions plus faces of any size. */
function readMesh(m: Rec): Poly | null {
  const f = m.f;
  const nv = m.num(['totvert', 'verts_num']), nf = m.num(['totpoly', 'faces_num']), nl = m.num(['totloop', 'corners_num']);
  if (!nv || !nf || !nl) return null;
  let pos: Float32Array | null = null;
  const pp = layer(m, ['vdata', 'vert_data'], 'position');
  if (pp && !pp.single) pos = f.floats(pp.p, nv * 3);
  if (!pos) {
    const mv = f.deref(m.ptr('mvert'), 'MVert');
    if (!mv) return null;
    pos = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) pos.set(mv.item(i).nums('co'), i * 3);
  }
  let corner: Int32Array | null = null;
  const cp = layer(m, ['ldata', 'corner_data'], '.corner_vert');
  if (cp && !cp.single) corner = f.ints(cp.p, nl);
  if (!corner) {
    const ml = f.deref(m.ptr('mloop'), 'MLoop');
    if (!ml) return null;
    corner = Int32Array.from({ length: nl }, (_, i) => ml.item(i).num('v'));
  }
  const faces: number[][] = [], mat: number[] = [], smooth: boolean[] = [];
  const offs = f.ints(m.ptr(['poly_offset_indices', 'face_offset_indices']), nf + 1);
  if (offs) {
    const mi = layer(m, ['pdata', 'face_data'], 'material_index'), sf = layer(m, ['pdata', 'face_data'], 'sharp_face');
    const mats = layerInts(f, mi, nf), sharp = layerBytes(f, sf, nf);
    for (let i = 0; i < nf; i++) { faces.push(Array.from(corner.subarray(offs[i], offs[i + 1]))); mat.push(mats?.[i] ?? 0); smooth.push(!sharp?.[i]); }
  } else {
    const mp = f.deref(m.ptr('mpoly'), 'MPoly');
    if (!mp) return null;
    const mi = layer(m, ['pdata'], 'material_index');
    const mats = layerInts(f, mi, nf);
    for (let i = 0; i < nf; i++) {
      const p = mp.item(i), s = p.num('loopstart'), n = p.num('totloop');
      faces.push(Array.from(corner.subarray(s, s + n)));
      mat.push(mats ? mats[i] : p.num('mat_nr'));
      smooth.push((p.num('flag') & 1) === 1);
    }
  }
  const ok = (x: number[]) => x.length >= 3 && x.every((v) => v >= 0 && v < nv);
  const keep = faces.map(ok);
  const auto = m.has('smoothresh') && (m.num('flag') & 32) ? m.num('smoothresh') : Math.PI;
  return { pos: Array.from(pos), faces: faces.filter((_, i) => keep[i]), mat: mat.filter((_, i) => keep[i]), smooth: smooth.filter((_, i) => keep[i]), angle: auto };
}

function baseColor(mt: Rec | null, seen: { textured: boolean }): THREE.Color {
  const c = new THREE.Color(0.8, 0.8, 0.8);
  if (!mt) return c;
  c.setRGB(mt.num('r', 0.8), mt.num('g', 0.8), mt.num('b', 0.8));
  const tree = mt.f.deref(mt.ptr('nodetree'), 'bNodeTree');
  if (tree) for (const n of tree.list('nodes', 'bNode')) {
    if (n.str('idname') !== 'ShaderNodeBsdfPrincipled') continue;
    for (const s of n.list('inputs', 'bNodeSocket')) {
      if (s.str('identifier') !== 'Base Color') continue;
      if (s.ptr('link')) seen.textured = true;
      const v = mt.f.deref(s.ptr('default_value'), 'bNodeSocketValueRGBA')?.nums('value');
      if (v?.length === 4) c.setRGB(v[0], v[1], v[2]);
    }
  }
  return c;
}

/** Mirror, subdivide, array and solidify are redone here. Everything else is reported. */
function applyModifiers(ob: Rec, p: Poly, skipped: Set<string>): Poly {
  for (const m of ob.list('modifiers')) {
    const md = m.sub('modifier');
    if (!md || !(md.num('mode') & 3)) continue;
    const kind = m.def.name.replace('ModifierData', '');
    if (kind === 'Subsurf') {
      const simple = m.num('subdivType') === 1;
      const levels = Math.min(3, Math.max(0, m.num('levels')));
      for (let i = 0; i < levels && p.faces.length < 60_000; i++) p = subdivide(p, simple);
      if (levels && !simple && !(m.num('flags') & 32)) p = limitSurface(p);
    } else if (kind === 'Mirror') {
      const flag = m.num('flag');
      const mo = m.ptr('mirror_ob');
      let mat: THREE.Matrix4 | null = null;
      const other = mo ? ob.f.deref(mo, 'Object') : null;
      if (other) mat = worldMatrix(other).invert().multiply(worldMatrix(ob));
      [8, 16, 32].forEach((bit, axis) => { if (flag & bit) p = mirrorPoly(p, axis, flag & 128 ? 0 : m.num('tolerance', 0.001), mat); });
    } else if (kind === 'Array' && m.num('fit_type') === 0) {
      const t = m.num('offset_type', 2);
      p = arrayPoly(p, Math.min(200, m.num('count', 2)), t & 1 ? m.nums('offset', [0, 0, 0]) : [0, 0, 0], t & 2 ? m.nums('scale', [1, 0, 0]) : [0, 0, 0]);
    } else if (kind === 'Solidify' && m.num('mode') === 0) {
      p = solidifyPoly(p, m.num('offset', 0.01), m.num('offset_fac', -1));
    } else if (kind === 'Nodes' && /smooth by angle|auto smooth/i.test(md.str('name'))) p = { ...p, angle: Math.PI / 6 };
    else if (kind === 'EdgeSplit') p = { ...p, angle: m.num('split_angle', Math.PI / 6) };
    else if (!/^(Triangulate|WeightedNormal|UVProject|Collision|Weld|NormalEdit)$/.test(kind)) skipped.add(md.str('name') || kind);
  }
  return p;
}

const EULER = ['XYZ', 'XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX'];
function worldMatrix(ob: Rec, depth = 0): THREE.Matrix4 {
  // older files store the finished matrix, constraints and all
  const done = ob.nums(['obmat', 'object_to_world']);
  if (done.length === 16 && done.some((v) => v !== 0) && done.every(Number.isFinite) && Math.abs(new THREE.Matrix4().fromArray(done).determinant()) > 1e-18) return new THREE.Matrix4().fromArray(done);
  const v3 = (n: string[], d: number) => new THREE.Vector3().fromArray(ob.nums(n, [d, d, d]));
  const loc = v3(['loc'], 0).add(v3(['dloc'], 0));
  const scale = v3(['size', 'scale'], 1).multiply(v3(['dscale', 'dsize'], 1));
  const mode = ob.num('rotmode', 1);
  const q = new THREE.Quaternion(), dq = new THREE.Quaternion();
  if (mode === 0) {
    const a = ob.nums('quat', [1, 0, 0, 0]), b = ob.nums('dquat', [1, 0, 0, 0]);
    q.set(a[1], a[2], a[3], a[0]).normalize();
    dq.set(b[1], b[2], b[3], b[0]).normalize();
  } else if (mode === -1) {
    q.setFromAxisAngle(new THREE.Vector3().fromArray(ob.nums('rotAxis', [0, 1, 0])).normalize(), ob.num('rotAngle'));
  } else {
    // Blender names the order things happen in; three.js names the matrix order, which is the reverse
    const order = [...(EULER[mode] ?? 'XYZ')].reverse().join('') as THREE.EulerOrder;
    const r = ob.nums('rot', [0, 0, 0]), d = ob.nums('drot', [0, 0, 0]);
    q.setFromEuler(new THREE.Euler(r[0], r[1], r[2], order));
    dq.setFromEuler(new THREE.Euler(d[0], d[1], d[2], order));
  }
  const local = new THREE.Matrix4().compose(loc, dq.multiply(q), scale);
  const parent = depth < 32 ? ob.f.deref(ob.ptr('parent'), 'Object') : null;
  if (!parent) return local;
  const inv = ob.nums('parentinv');
  const m = worldMatrix(parent, depth + 1);
  if (inv.length === 16) m.multiply(new THREE.Matrix4().fromArray(inv));
  return m.multiply(local);
}

interface Found { ob: Rec; m: THREE.Matrix4 }
/** Every object in a collection, following nested and instanced collections. */
function collect(col: Rec, base: THREE.Matrix4, out: Found[], depth: number) {
  if (depth > 12 || (col.num('flag') & 8) !== 0) return;
  for (const co of col.list('gobject', 'CollectionObject')) {
    const ob = col.f.deref(co.ptr('ob'), 'Object');
    if (ob) addObject(ob, base, out, depth);
  }
  for (const ch of col.list('children', 'CollectionChild')) {
    const c = col.f.deref(ch.ptr('collection'), 'Collection');
    if (c) collect(c, base, out, depth + 1);
  }
}
function addObject(ob: Rec, base: THREE.Matrix4, out: Found[], depth: number) {
  if (out.length > 5000) return;
  const m = base.clone().multiply(worldMatrix(ob));
  out.push({ ob, m });
  if ((ob.num('transflag') & 256) === 0 || depth > 6) return;
  const g = ob.f.deref(ob.ptr(['dup_group', 'instance_collection']), ob.f.struct('Collection') ? 'Collection' : 'Group');
  if (!g) return;
  const off = g.nums(['dupli_ofs', 'instance_offset'], [0, 0, 0]);
  collect(g, m.multiply(new THREE.Matrix4().makeTranslation(-off[0], -off[1], -off[2])), out, depth + 1);
}

export interface BlendScene { root: THREE.Group; note?: string }

export async function loadBlend(buf: ArrayBuffer): Promise<BlendScene> {
  const f = new BlendFile(await unpack(buf));
  const found: Found[] = [];
  const I = new THREE.Matrix4();
  const glob = f.all('GLOB')[0];
  const scene = (glob && f.deref(glob.ptr('curscene'), 'Scene')) || f.all('SC')[0];
  if (scene) {
    const master = f.deref(scene.ptr('master_collection'), 'Collection');
    if (master) collect(master, I, found, 0);
    else for (const b of scene.list('base', 'Base')) { const ob = f.deref(b.ptr('object'), 'Object'); if (ob) addObject(ob, I, found, 0); }
  }
  if (!found.length) for (const ob of f.all('OB')) found.push({ ob, m: worldMatrix(ob) });

  const meshes = found.filter(({ ob }) => ob.num('type') === OB_MESH);
  // wire and bounds display usually marks helper objects, such as boolean cutters
  const shown = meshes.filter(({ ob }) => (ob.num(['visibility_flag', 'restrictflag']) & 4) === 0 && ![1, 2].includes(ob.num('dt', 5)));
  const use = shown.length ? shown : meshes;

  const root = new THREE.Group();
  root.rotation.x = -Math.PI / 2; // Blender is Z-up
  const skipped = new Set<string>();
  const cache = new Map<string, THREE.BufferGeometry>();
  const seen = { textured: false };
  const colors = new Map<bigint, THREE.MeshStandardMaterial>();
  const material = (p: bigint) => {
    let m = colors.get(p);
    if (!m) { m = new THREE.MeshStandardMaterial({ color: baseColor(p ? f.deref(p, 'Material') : null, seen), roughness: 0.85, side: THREE.DoubleSide }); colors.set(p, m); }
    return m;
  };
  for (const { ob, m } of use) {
    const me = f.deref(ob.ptr('data'), 'Mesh');
    if (!me) continue;
    const key = `${ob.at}`;
    let geo = cache.get(key);
    if (!geo) {
      const base = readMesh(me);
      if (!base || !base.faces.length) continue;
      geo = polyToGeometry(applyModifiers(ob, base, skipped));
      cache.set(key, geo);
    }
    const slots = Math.max(1, me.num('totcol'), ob.num('totcol'));
    const own = f.pointers(me.ptr('mat'), slots), over = f.pointers(ob.ptr('mat'), slots), bits = f.bytes(ob.ptr('matbits'), Math.min(slots, over.length));
    const mats = Array.from({ length: slots }, (_, i) => material((bits?.[i] ? over[i] : own[i]) ?? own[i] ?? 0n));
    for (const g of geo.groups) if ((g.materialIndex ?? 0) >= mats.length) g.materialIndex = mats.length - 1;
    const mesh = new THREE.Mesh(geo, geo.groups.length ? mats : mats[0]);
    mesh.name = ob.id;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(m);
    root.add(mesh);
  }
  if (!root.children.length) {
    const others = found.some(({ ob }) => [2, 3, 4, 5, 26, 27].includes(ob.num('type')));
    throw new Error(others ? 'This Blender file only has curves, text or other non-mesh objects. In Blender, use Object > Convert > Mesh and save again.' : 'This Blender file has no mesh objects in it.');
  }
  const bits: string[] = [];
  if (seen.textured) bits.push('Image textures are not read from .blend files. Export GLB to keep them'); 
  if (skipped.size) bits.push(`Not applied: ${[...skipped].slice(0, 4).join(', ')}${skipped.size > 4 ? ' and more' : ''}. Apply them in Blender, or export GLB, for an exact match`);
  if (found.some(({ ob }) => ob.num('type') === 25 || ob.ptr('adt'))) bits.push('Blender animation does not come through. Export GLB to keep it');
  return { root, note: bits.length ? bits.join('. ') + '.' : undefined };
}
