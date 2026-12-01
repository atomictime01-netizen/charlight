export const JS_SOURCE = String.raw`/*
 * @TITLE@, drawn with characters in your terminal.
 *
 * Run it:  node @BASE@.mjs        (Node 16 or newer, nothing to install)
 * VS Code: open this file, then Terminal > New Terminal, and type the line above.
 * Stop:    Ctrl+C
 * Tip:     make the terminal bigger for more detail.
 */
import { inflateSync } from "node:zlib";

// ---- change these ----
const COLS = @COLS@;            // most characters across
const ASPECT = @ASPECT@;       // frame width / height
const MOTION = "@MOTION@";     // tumble, spin, swing, bounce, float, pulse or still
const TURNS = @TURNS@;            // turns per loop
const LOOP = @LOOP@;             // seconds per loop
const TURN = @YAW@, TILT = @PITCH@, ZOOM = @ZOOM@;
const LIGHT_SIDE = @LIGHT@, LIGHT_UP = @LIGHTY@, CONTRAST = @CONTRAST@;
const RAMP = [...@RAMP@];       // faint to heavy
const CODE = [...@CODE@];       // when set, the object is drawn with this text instead
const COLOR = "@COLOR@";        // one, gradient or object
const INK = [@INK@], SHADE = [@SHADE@], BACK = [@BG@];
const FPS = 30;

// ---- about this object ----
const SOFT = @SOFT@;            // fade the ink as well as changing the character
const DARKEST = @LO@, BRIGHTEST = @HI@;
const VERTS = @VERTS@, TRIS = @TRIS@, POSES = @FRAMES@, POSE_LOOPS = @POSE@;
const REACH = @REACH@, TALL = @TALL@;
const HAS_FACE_COLORS = !!@FACE@, FLAT_COLOR = [@FLAT@];
const HAS_PICTURE = !!@UV@, PIC_W = @TEXW@, PIC_H = @TEXH@, PIC_N = @TEXN@, PIC_C = @TEXC@, PIC_LOOPS = @TEXLOOPS@;
const rad = (d) => (d * Math.PI) / 180;
const clamp = (v) => Math.min(1, Math.max(0, v));

/** Unpacks the points, triangles, colours and picture at the bottom of this file. */
function load() {
  const raw = inflateSync(Buffer.from(DATA, "base64"));
  let at = 0;
  const take = (bytes, count, read) => {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = read(at + i * bytes);
    at += bytes * count;
    return out;
  };
  const flat = take(2, POSES * VERTS * 3, (o) => raw.readInt16LE(o) / @SCALE@);
  const poses = Array.from({ length: POSES }, (_, p) => flat.subarray(p * VERTS * 3, (p + 1) * VERTS * 3));
  const tris = Uint16Array.from(take(2, TRIS * 3, (o) => raw.readUInt16LE(o)));
  const colors = HAS_FACE_COLORS ? take(1, TRIS * 3, (o) => raw[o] / 255) : null;
  const uvs = HAS_PICTURE ? take(2, VERTS * 2, (o) => raw.readUInt16LE(o) / 65535) : null;
  return { poses, tris, colors, uvs, picture: raw.subarray(at), norms: poses.map((p) => normals(p, tris)) };
}

/** Which way the surface faces at each point. */
function normals(p, tris) {
  const n = new Float32Array(p.length);
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i] * 3, b = tris[i + 1] * 3, c = tris[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const k of [a, b, c]) { n[k] += x; n[k + 1] += y; n[k + 2] += z; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

/** Rotation, height and size at a moment in the loop. */
function pose(phase) {
  const a = phase * TURNS * Math.PI * 2;
  const p = { rx: 0, ry: 0, rz: 0, y: 0, s: 1 };
  if (MOTION === "spin") p.ry = a;
  else if (MOTION === "tumble") { p.rx = a * 2; p.rz = a; }
  else if (MOTION === "swing") p.ry = Math.sin(a) * 0.8;
  else if (MOTION === "bounce") { p.ry = a; p.y = Math.abs(Math.sin(a)) * 0.45 - 0.22; }
  else if (MOTION === "float") { p.ry = Math.sin(a) * 0.35; p.rx = Math.cos(a) * 0.18; p.y = Math.sin(a) * 0.08; }
  else if (MOTION === "pulse") { p.ry = a; p.s = 1 + Math.sin(a * 2) * 0.08; }
  return p;
}

const mul = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const rotX = (t) => [[1, 0, 0], [0, Math.cos(t), -Math.sin(t)], [0, Math.sin(t), Math.cos(t)]];
const rotY = (t) => [[Math.cos(t), 0, Math.sin(t)], [0, 1, 0], [-Math.sin(t), 0, Math.cos(t)]];
const rotZ = (t) => [[Math.cos(t), -Math.sin(t), 0], [Math.sin(t), Math.cos(t), 0], [0, 0, 1]];

/** How far back to stand so the object always fits. */
function camera(aspect) {
  const half = Math.tan(rad(16));
  const ball = 1.12 / Math.sin(Math.atan(half * Math.min(1, aspect)));
  if (MOTION === "tumble") return ball / ZOOM;
  const lean = Math.abs(rad(TILT)) + (MOTION === "float" ? 0.2 : 0);
  const tall = TALL * Math.cos(lean) + REACH * Math.sin(lean) + (MOTION === "float" ? 0.08 : MOTION === "bounce" ? 0.25 : 0);
  const grow = MOTION === "pulse" ? 1.08 : 1;
  const upright = (Math.max((tall * 1.1) / half, (REACH * 1.1) / (half * aspect)) + REACH) * grow;
  return Math.min(ball * grow * (MOTION === "bounce" ? 1.3 : 1), upright) / ZOOM;
}

function frame(model, t, cols, rows) {
  const { poses, tris, colors, uvs, picture, norms } = model;
  const phase = (t % LOOP) / LOOP;
  const p = pose(phase);
  const rig = mul(rotX(rad(TILT)), rotY(rad(TURN)));
  const m = mul(rig, mul(mul(rotX(p.rx), rotY(p.ry)), rotZ(p.rz)));
  let points = poses[0], norm = norms[0];
  if (POSES > 1) { // the object's own animation, blended between saved poses
    const f = ((phase * POSE_LOOPS) % 1) * POSES, k = Math.floor(f) % POSES, u = f - Math.floor(f);
    const a = poses[k], b = poses[(k + 1) % POSES];
    points = a.map((v, i) => v + (b[i] - v) * u);
    norm = norms[k];
  }
  const aspect = (cols * 0.5) / rows, cam = camera(aspect), f = 1 / Math.tan(rad(16));
  const kx = ((f / aspect) * cols) / 2, ky = (f * rows) / 2;
  const az = rad(LIGHT_SIDE), el = rad(LIGHT_UP);
  const L = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];

  // move every point into place and light it
  const X = new Float64Array(VERTS), Y = new Float64Array(VERTS), W = new Float64Array(VERTS), F = new Float64Array(VERTS), B = new Float64Array(VERTS);
  for (let i = 0; i < VERTS; i++) {
    const x = points[i * 3], y = points[i * 3 + 1], z = points[i * 3 + 2];
    const v = m.map((r, j) => (r[0] * x + r[1] * y + r[2] * z) * p.s + rig[j][1] * p.y);
    const d = cam - v[2], w = d > 0.05 ? 1 / d : 0;
    const n = m.map((r) => r[0] * norm[i * 3] + r[1] * norm[i * 3 + 1] + r[2] * norm[i * 3 + 2]);
    const a = n[0] * L[0] + n[1] * L[1] + n[2] * L[2], b = n[0] * 0.421 - n[1] * 0.337 + n[2] * 0.842;
    X[i] = cols / 2 + v[0] * w * kx; Y[i] = rows / 2 - v[1] * w * ky; W[i] = w;
    F[i] = ((0.28 + 3 * Math.max(0, a) + 0.35 * Math.max(0, b)) / Math.PI) ** 0.4545;
    B[i] = ((0.28 + 3 * Math.max(0, -a) + 0.35 * Math.max(0, -b)) / Math.PI) ** 0.4545;
  }

  // fill triangles, keeping whatever is nearest
  const count = cols * rows;
  const near = new Float64Array(count), who = new Int32Array(count).fill(-1), glow = new Float64Array(count);
  const su = new Float64Array(uvs ? count : 0), sv = new Float64Array(uvs ? count : 0);
  for (let ti = 0; ti < TRIS; ti++) {
    const a = tris[ti * 3], b = tris[ti * 3 + 1], c = tris[ti * 3 + 2];
    if (!(W[a] && W[b] && W[c])) continue;
    const x0 = X[a], y0 = Y[a], x1 = X[b], y1 = Y[b], x2 = X[c], y2 = Y[c];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-9) continue;
    const S = area > 0 ? B : F; // seen from behind or in front
    const left = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - 0.5)), right = Math.min(cols - 1, Math.floor(Math.max(x0, x1, x2) - 0.5));
    const top = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - 0.5)), bottom = Math.min(rows - 1, Math.floor(Math.max(y0, y1, y2) - 0.5));
    for (let r = top; r <= bottom; r++) for (let q = left; q <= right; q++) {
      const px = q + 0.5, py = r + 0.5;
      const e1 = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / area;
      const e2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / area;
      if (e1 < -1e-6 || e2 < -1e-6 || e1 + e2 > 1.000001) continue;
      const e0 = 1 - e1 - e2, w = e0 * W[a] + e1 * W[b] + e2 * W[c], i = r * cols + q;
      if (w <= near[i]) continue;
      near[i] = w; who[i] = ti; glow[i] = e0 * S[a] + e1 * S[b] + e2 * S[c];
      if (uvs) {
        su[i] = (e0 * W[a] * uvs[a * 2] + e1 * W[b] * uvs[b * 2] + e2 * W[c] * uvs[c * 2]) / w;
        sv[i] = (e0 * W[a] * uvs[a * 2 + 1] + e1 * W[b] * uvs[b * 2 + 1] + e2 * W[c] * uvs[c * 2 + 1]) / w;
      }
    }
  }

  // turn brightness into characters
  const page = HAS_PICTURE ? Math.floor(((phase * PIC_LOOPS) % 1) * PIC_N) * PIC_W * PIC_H * PIC_C : 0;
  const span = BRIGHTEST - DARKEST || 1, steps = RAMP.length;
  let out = "\x1b[H", inkNow = "";
  for (let i = 0; i < count; i++) {
    if (i && i % cols === 0) out += "\r\n";
    if (who[i] < 0) { out += " "; continue; }
    let rgb;
    if (HAS_PICTURE) {
      const j = page + (Math.min(PIC_H - 1, Math.max(0, Math.floor(sv[i] * PIC_H))) * PIC_W + Math.min(PIC_W - 1, Math.max(0, Math.floor(su[i] * PIC_W)))) * PIC_C;
      rgb = PIC_C === 3 ? [picture[j] / 255, picture[j + 1] / 255, picture[j + 2] / 255] : Array(3).fill(picture[j] / 255);
    } else rgb = [0, 1, 2].map((k) => Math.min(1, (colors ? colors[who[i] * 3 + k] : FLAT_COLOR[k] / 255) * glow[i]));
    let v = clamp((rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 - DARKEST) / span);
    if (!HAS_PICTURE) v = v ** 1.6;
    v = clamp((v - 0.5) * CONTRAST + 0.5);
    let ch, fade = 1;
    if (CODE.length) { ch = CODE[i % CODE.length]; fade = (28 + 227 * v) / 255; }
    else if (HAS_PICTURE) { // pictures may go blank in the dark
      const k = Math.min(steps, Math.floor(v * (steps + 1)));
      if (k === 0) { out += " "; continue; }
      ch = RAMP[k - 1];
    } else ch = RAMP[Math.min(steps - 1, Math.floor(v * steps))];
    if (SOFT && !CODE.length) fade = (70 + 185 * v) / 255;
    let ink = INK;
    if (COLOR === "object") { const k = Math.max(1, 70 / Math.max(...rgb.map((x) => x * 255), 1)); ink = rgb.map((x) => Math.min(255, x * 255 * k + 12)); }
    else if (COLOR === "gradient") ink = INK.map((n, k) => SHADE[k] + (n - SHADE[k]) * v);
    if (fade < 1 || COLOR !== "one") ink = ink.map((n, k) => Math.floor(Math.floor(BACK[k] + (n - BACK[k]) * fade) / 6) * 6);
    const key = ink.join(";");
    if (key !== inkNow) { out += "\x1b[38;2;" + key + "m"; inkNow = key; }
    out += ch;
  }
  return out;
}

const option = (name) => { const i = process.argv.indexOf(name); return i < 0 ? "" : process.argv[i + 1]; };

function screenSize() {
  const fixed = option("--size");
  if (fixed) return fixed.split("x").map(Number);
  const wide = process.stdout.columns || 80, high = process.stdout.rows || 24;
  const rows = Math.max(4, Math.min(high - 1, Math.round((COLS * 0.5) / ASPECT)));
  const cols = Math.max(8, Math.min(wide - 1, COLS, Math.round(rows * ASPECT * 2)));
  return [cols, Math.max(4, Math.min(rows, Math.round((cols * 0.5) / ASPECT)))];
}

function main() {
  const model = load();
  const limit = Number(option("--frames") || 0); // 0 runs until Ctrl+C
  const paper = "\x1b[48;2;" + BACK.join(";") + "m\x1b[38;2;" + INK.join(";") + "m";
  const start = performance.now();
  let shown = 0, last = "";
  const stop = () => { process.stdout.write("\x1b[0m\x1b[?25h\r\n", () => process.exit(0)); };
  process.on("SIGINT", stop);
  process.stdout.write("\x1b[?25l");
  const tick = () => {
    const began = performance.now(), size = screenSize();
    let out = paper;
    if (size.join() !== last) { out += "\x1b[2J"; last = size.join(); }
    process.stdout.write(out + frame(model, limit ? shown / FPS : (began - start) / 1000, size[0], size[1]));
    if (limit && ++shown >= limit) return stop();
    setTimeout(tick, Math.max(0, 1000 / FPS - (performance.now() - began)));
  };
  tick();
}

// ---- the object: points, triangles, colours and picture, packed ----
//DATA//

main();
`;
