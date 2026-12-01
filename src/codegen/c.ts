export const C_SOURCE = String.raw`/*
 * @TITLE@, drawn with characters in your terminal.
 *
 * Build and run, Mac or Linux:    gcc @BASE@.c -o @BASE@ -lm && ./@BASE@
 * Build and run, Windows (MSVC):  cl /O2 @BASE@.c && @BASE@
 * Stop:  Ctrl+C
 * Tip:   make the terminal bigger for more detail.
 */
#define _CRT_SECURE_NO_WARNINGS
#include <math.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#else
#include <sys/ioctl.h>
#include <time.h>
#include <unistd.h>
#endif

/* ---- change these ---- */
#define COLS @COLS@              /* most characters across */
#define ASPECT @ASPECT@         /* frame width / height */
static const char *MOTION = "@MOTION@"; /* tumble, spin, swing, bounce, float, pulse or still */
#define TURNS @TURNS@              /* turns per loop */
#define LOOP_SECONDS (@LOOP@ * 1.0)
#define TURN_DEG (@YAW@ * 1.0)
#define TILT_DEG (@PITCH@ * 1.0)
#define ZOOM (@ZOOM@ * 1.0)
#define LIGHT_SIDE (@LIGHT@ * 1.0)
#define LIGHT_UP (@LIGHTY@ * 1.0)
#define CONTRAST (@CONTRAST@ * 1.0)
static const char *RAMP[] = {@RAMP@}; /* faint to heavy */
#define RAMP_N @RAMPN@
/* when not empty, the object is drawn with this text instead */
static const char *CODE =
    @CODE@;
static const char *COLOR = "@COLOR@"; /* one, gradient or object */
static const int INK[3] = {@INK@}, SHADE[3] = {@SHADE@}, BACK[3] = {@BG@};
#define FPS 30

/* ---- about this object ---- */
#define SOFT @SOFT@
#define DARKEST (@LO@ * 1.0)
#define BRIGHTEST (@HI@ * 1.0)
#define VERTS @VERTS@
#define TRIS @TRIS@
#define POSES @FRAMES@
#define POSE_LOOPS @POSE@
#define REACH (@REACH@ * 1.0)
#define TALL (@TALL@ * 1.0)
#define HAS_FACE_COLORS @FACE@
static const int FLAT_COLOR[3] = {@FLAT@};
#define HAS_PICTURE @UV@
#define PIC_W @TEXW@
#define PIC_H @TEXH@
#define PIC_N @TEXN@
#define PIC_C @TEXC@
#define PIC_LOOPS @TEXLOOPS@
#define PI 3.14159265358979323846
#define RAD(d) ((d) * PI / 180.0)

/* ---- the object: points, triangles, colours and picture ---- */
//DATA//

typedef struct { double x, y, w, front, back; } Spot;
static double norms[POSES][VERTS][3];
static Spot spots[VERTS];
static volatile sig_atomic_t running = 1;
static void stop(int s) { (void)s; running = 0; }
static double clamp01(double v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
static int is(const char *a, const char *b) { return strcmp(a, b) == 0; }
static double point(int p, int i, int c) { return POS[(p * VERTS + i) * 3 + c] / @SCALE@.0; }

/* Which way the surface faces at each point. */
static void find_normals(int p) {
  int t, i, k;
  for (t = 0; t < TRIS; t++) {
    const unsigned short *v = TRI + t * 3;
    double u[3], w[3], n[3];
    for (k = 0; k < 3; k++) {
      u[k] = point(p, v[1], k) - point(p, v[0], k);
      w[k] = point(p, v[2], k) - point(p, v[0], k);
    }
    n[0] = u[1] * w[2] - u[2] * w[1];
    n[1] = u[2] * w[0] - u[0] * w[2];
    n[2] = u[0] * w[1] - u[1] * w[0];
    for (i = 0; i < 3; i++) for (k = 0; k < 3; k++) norms[p][v[i]][k] += n[k];
  }
  for (i = 0; i < VERTS; i++) {
    double *n = norms[p][i], l = sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
    if (l > 0) for (k = 0; k < 3; k++) n[k] /= l;
  }
}

static void mul(double a[3][3], double b[3][3], double out[3][3]) {
  double r[3][3];
  int i, j;
  for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) r[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
  memcpy(out, r, sizeof r);
}
static void turn(int axis, double t, double m[3][3]) {
  int a = (axis + 1) % 3, b = (axis + 2) % 3;
  memset(m, 0, sizeof(double) * 9);
  m[axis][axis] = 1;
  m[a][a] = m[b][b] = cos(t);
  m[a][b] = -sin(t);
  m[b][a] = sin(t);
}

/* How far back to stand so the object always fits. */
static double camera(double aspect) {
  double half = tan(RAD(16)), ball = 1.12 / sin(atan(half * (aspect < 1 ? aspect : 1)));
  double lean, tall, grow, up, side, upright, far_away;
  if (is(MOTION, "tumble")) return ball / ZOOM;
  lean = fabs(RAD(TILT_DEG)) + (is(MOTION, "float") ? 0.2 : 0);
  tall = TALL * cos(lean) + REACH * sin(lean) + (is(MOTION, "float") ? 0.08 : is(MOTION, "bounce") ? 0.25 : 0);
  grow = is(MOTION, "pulse") ? 1.08 : 1;
  up = tall * 1.1 / half;
  side = REACH * 1.1 / (half * aspect);
  upright = ((up > side ? up : side) + REACH) * grow;
  far_away = ball * grow * (is(MOTION, "bounce") ? 1.3 : 1);
  return (far_away < upright ? far_away : upright) / ZOOM;
}

static char *out_buf = NULL;
static size_t out_len = 0, out_cap = 0;
static void put(const char *s) {
  size_t n = strlen(s);
  if (out_len + n + 1 > out_cap) {
    out_cap = (out_len + n + 1) * 2;
    out_buf = (char *)realloc(out_buf, out_cap);
    if (!out_buf) exit(1);
  }
  memcpy(out_buf + out_len, s, n + 1);
  out_len += n;
}

static void frame(double t, int cols, int rows) {
  double phase = fmod(t, LOOP_SECONDS) / LOOP_SECONDS, a = phase * TURNS * PI * 2;
  double rx = 0, ry = 0, rz = 0, lift = 0, size = 1;
  double rig[3][3], m[3][3], tmp[3][3], aspect = cols * 0.5 / rows, cam = camera(aspect), f = 1 / tan(RAD(16));
  double kx = f / aspect * cols / 2, ky = f * rows / 2, az = RAD(LIGHT_SIDE), el = RAD(LIGHT_UP);
  double light[3], u = 0, span = BRIGHTEST - DARKEST;
  int i, k, ti, k0 = 0, k1 = 0, count = cols * rows, page = 0, old[3] = {-1, -1, -1};
  double *near_w = (double *)calloc(count, sizeof(double)), *glow = (double *)calloc(count, sizeof(double));
  double *su = (double *)calloc(count, sizeof(double)), *sv = (double *)calloc(count, sizeof(double));
  int *who = (int *)malloc(count * sizeof(int));
  static char cut[8];
  const char *cp = CODE;

  if (!near_w || !glow || !su || !sv || !who) exit(1);
  if (is(MOTION, "spin")) ry = a;
  else if (is(MOTION, "tumble")) { rx = a * 2; rz = a; }
  else if (is(MOTION, "swing")) ry = sin(a) * 0.8;
  else if (is(MOTION, "bounce")) { ry = a; lift = fabs(sin(a)) * 0.45 - 0.22; }
  else if (is(MOTION, "float")) { ry = sin(a) * 0.35; rx = cos(a) * 0.18; lift = sin(a) * 0.08; }
  else if (is(MOTION, "pulse")) { ry = a; size = 1 + sin(a * 2) * 0.08; }

  turn(0, RAD(TILT_DEG), rig); turn(1, RAD(TURN_DEG), tmp); mul(rig, tmp, rig);
  turn(0, rx, m); turn(1, ry, tmp); mul(m, tmp, m); turn(2, rz, tmp); mul(m, tmp, m);
  mul(rig, m, m);
  light[0] = sin(az) * cos(el); light[1] = sin(el); light[2] = cos(az) * cos(el);
  if (POSES > 1) { /* the object's own animation, blended between saved poses */
    double fr = fmod(phase * POSE_LOOPS, 1.0) * POSES;
    k0 = (int)fr % POSES; k1 = (k0 + 1) % POSES; u = fr - floor(fr);
  }

  /* move every point into place and light it */
  for (i = 0; i < VERTS; i++) {
    double p[3], v[3], n[3], d, w, la, lb;
    for (k = 0; k < 3; k++) { p[k] = point(k0, i, k); if (POSES > 1) p[k] += (point(k1, i, k) - p[k]) * u; }
    for (k = 0; k < 3; k++) {
      v[k] = (m[k][0] * p[0] + m[k][1] * p[1] + m[k][2] * p[2]) * size + rig[k][1] * lift;
      n[k] = m[k][0] * norms[k0][i][0] + m[k][1] * norms[k0][i][1] + m[k][2] * norms[k0][i][2];
    }
    d = cam - v[2];
    w = d > 0.05 ? 1 / d : 0;
    la = n[0] * light[0] + n[1] * light[1] + n[2] * light[2];
    lb = n[0] * 0.421 - n[1] * 0.337 + n[2] * 0.842;
    spots[i].x = cols / 2.0 + v[0] * w * kx;
    spots[i].y = rows / 2.0 - v[1] * w * ky;
    spots[i].w = w;
    spots[i].front = pow((0.28 + 3 * (la > 0 ? la : 0) + 0.35 * (lb > 0 ? lb : 0)) / PI, 0.4545);
    spots[i].back = pow((0.28 + 3 * (la < 0 ? -la : 0) + 0.35 * (lb < 0 ? -lb : 0)) / PI, 0.4545);
  }

  /* fill triangles, keeping whatever is nearest */
  for (i = 0; i < count; i++) who[i] = -1;
  for (ti = 0; ti < TRIS; ti++) {
    int ia = TRI[ti * 3], ib = TRI[ti * 3 + 1], ic = TRI[ti * 3 + 2], r, q, left, right, top, bottom;
    Spot A = spots[ia], B = spots[ib], C = spots[ic];
    double area, sa, sb, sc, lo, hi;
    if (!(A.w > 0 && B.w > 0 && C.w > 0)) continue;
    area = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y);
    if (fabs(area) < 1e-9) continue;
    sa = area > 0 ? A.back : A.front; /* seen from behind or in front */
    sb = area > 0 ? B.back : B.front;
    sc = area > 0 ? C.back : C.front;
    lo = fmin(A.x, fmin(B.x, C.x)); hi = fmax(A.x, fmax(B.x, C.x));
    left = (int)fmax(0, ceil(lo - 0.5)); right = (int)fmin(cols - 1, floor(hi - 0.5));
    lo = fmin(A.y, fmin(B.y, C.y)); hi = fmax(A.y, fmax(B.y, C.y));
    top = (int)fmax(0, ceil(lo - 0.5)); bottom = (int)fmin(rows - 1, floor(hi - 0.5));
    for (r = top; r <= bottom; r++) for (q = left; q <= right; q++) {
      double px = q + 0.5, py = r + 0.5, e0, w;
      double e1 = ((px - A.x) * (C.y - A.y) - (C.x - A.x) * (py - A.y)) / area;
      double e2 = ((B.x - A.x) * (py - A.y) - (px - A.x) * (B.y - A.y)) / area;
      int at = r * cols + q;
      if (e1 < -1e-6 || e2 < -1e-6 || e1 + e2 > 1.000001) continue;
      e0 = 1 - e1 - e2;
      w = e0 * A.w + e1 * B.w + e2 * C.w;
      if (w <= near_w[at]) continue;
      near_w[at] = w; who[at] = ti; glow[at] = e0 * sa + e1 * sb + e2 * sc;
      if (HAS_PICTURE) {
        su[at] = (e0 * A.w * UV[ia * 2] + e1 * B.w * UV[ib * 2] + e2 * C.w * UV[ic * 2]) / w / 65535;
        sv[at] = (e0 * A.w * UV[ia * 2 + 1] + e1 * B.w * UV[ib * 2 + 1] + e2 * C.w * UV[ic * 2 + 1]) / w / 65535;
      }
    }
  }

  /* turn brightness into characters */
  if (HAS_PICTURE) page = (int)(fmod(phase * PIC_LOOPS, 1.0) * PIC_N) * PIC_W * PIC_H * PIC_C;
  if (span == 0) span = 1;
  put("\x1b[H");
  for (i = 0; i < count; i++) {
    double rgb[3], v, fade = 1, ink[3], big;
    const char *ch = " ";
    char esc[40];
    int now[3];
    if (i && i % cols == 0) put("\r\n");
    if (*CODE) { /* one character of the text per cell, whether or not it shows */
      int n = 1;
      if (!*cp) cp = CODE;
      while (((unsigned char)cp[n] & 0xC0) == 0x80) n++;
      memcpy(cut, cp, n); cut[n] = 0; cp += n;
    }
    if (who[i] < 0) { put(" "); continue; }
    if (HAS_PICTURE) {
      int x = (int)(su[i] * PIC_W), y = (int)(sv[i] * PIC_H), j;
      x = x < 0 ? 0 : x > PIC_W - 1 ? PIC_W - 1 : x;
      y = y < 0 ? 0 : y > PIC_H - 1 ? PIC_H - 1 : y;
      j = page + (y * PIC_W + x) * PIC_C;
      for (k = 0; k < 3; k++) rgb[k] = TEX[j + (PIC_C == 3 ? k : 0)] / 255.0;
    } else for (k = 0; k < 3; k++) rgb[k] = clamp01((HAS_FACE_COLORS ? FACE[who[i] * 3 + k] : FLAT_COLOR[k]) / 255.0 * glow[i]);
    v = clamp01((rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 - DARKEST) / span);
    if (!HAS_PICTURE) v = pow(v, 1.6);
    v = clamp01((v - 0.5) * CONTRAST + 0.5);
    if (*CODE) { ch = cut; fade = (28 + 227 * v) / 255; }
    else if (HAS_PICTURE) { /* pictures may go blank in the dark */
      int s = (int)(v * (RAMP_N + 1));
      if (s > RAMP_N) s = RAMP_N;
      if (s == 0) { put(" "); continue; }
      ch = RAMP[s - 1];
    } else { int s = (int)(v * RAMP_N); ch = RAMP[s > RAMP_N - 1 ? RAMP_N - 1 : s]; }
    if (SOFT && !*CODE) fade = (70 + 185 * v) / 255;
    big = fmax(fmax(fmax(rgb[0], rgb[1]), rgb[2]) * 255, 1);
    for (k = 0; k < 3; k++) {
      if (is(COLOR, "object")) ink[k] = fmin(255, rgb[k] * 255 * fmax(1, 70 / big) + 12);
      else if (is(COLOR, "gradient")) ink[k] = SHADE[k] + (INK[k] - SHADE[k]) * v;
      else ink[k] = INK[k];
      now[k] = fade < 1 || !is(COLOR, "one") ? (int)(BACK[k] + (ink[k] - BACK[k]) * fade) / 6 * 6 : INK[k];
    }
    if (now[0] != old[0] || now[1] != old[1] || now[2] != old[2]) {
      sprintf(esc, "\x1b[38;2;%d;%d;%dm", now[0], now[1], now[2]);
      put(esc);
      memcpy(old, now, sizeof old);
    }
    put(ch);
  }
  free(near_w); free(glow); free(su); free(sv); free(who);
}

static void term_size(int *w, int *h) {
  *w = 80; *h = 24;
#ifdef _WIN32
  { CONSOLE_SCREEN_BUFFER_INFO b;
    if (GetConsoleScreenBufferInfo(GetStdHandle(STD_OUTPUT_HANDLE), &b)) { *w = b.srWindow.Right - b.srWindow.Left + 1; *h = b.srWindow.Bottom - b.srWindow.Top + 1; } }
#else
  { struct winsize s; if (ioctl(1, TIOCGWINSZ, &s) == 0 && s.ws_col) { *w = s.ws_col; *h = s.ws_row; } }
#endif
}
static double clock_now(void) {
#ifdef _WIN32
  LARGE_INTEGER c, q;
  QueryPerformanceCounter(&c); QueryPerformanceFrequency(&q);
  return (double)c.QuadPart / (double)q.QuadPart;
#else
  struct timespec s;
  clock_gettime(CLOCK_MONOTONIC, &s);
  return s.tv_sec + s.tv_nsec / 1e9;
#endif
}
static void rest(double s) {
  if (s <= 0) return;
#ifdef _WIN32
  Sleep((DWORD)(s * 1000));
#else
  { struct timespec t; t.tv_sec = (time_t)s; t.tv_nsec = (long)((s - (double)t.tv_sec) * 1e9); nanosleep(&t, NULL); }
#endif
}

int main(int argc, char **argv) {
  int i, limit = 0, shown = 0, fw = 0, fh = 0, lc = 0, lr = 0;
  double start;
  char paper[80];
#ifdef _WIN32
  DWORD mode = 0;
  HANDLE con = GetStdHandle(STD_OUTPUT_HANDLE);
  SetConsoleOutputCP(65001);
  if (GetConsoleMode(con, &mode)) SetConsoleMode(con, mode | 0x0004); /* colours in older Windows terminals */
#endif
  for (i = 1; i + 1 < argc; i++) {
    if (is(argv[i], "--frames")) limit = atoi(argv[i + 1]);
    if (is(argv[i], "--size")) sscanf(argv[i + 1], "%dx%d", &fw, &fh);
  }
  for (i = 0; i < POSES; i++) find_normals(i);
  signal(SIGINT, stop);
  sprintf(paper, "\x1b[48;2;%d;%d;%dm\x1b[38;2;%d;%d;%dm", BACK[0], BACK[1], BACK[2], INK[0], INK[1], INK[2]);
  start = clock_now();
  while (running) {
    double began = clock_now();
    int w, h, cols = fw, rows = fh;
    if (!fw) {
      int want = (int)floor(COLS * 0.5 / ASPECT + 0.5);
      term_size(&w, &h);
      rows = h - 1 < want ? h - 1 : want;
      if (rows < 4) rows = 4;
      cols = (int)floor(rows * ASPECT * 2 + 0.5);
      if (cols > COLS) cols = COLS;
      if (cols > w - 1) cols = w - 1;
      if (cols < 8) cols = 8;
      want = (int)floor(cols * 0.5 / ASPECT + 0.5);
      if (rows > want) rows = want;
      if (rows < 4) rows = 4;
    }
    out_len = 0;
    put(shown ? paper : "\x1b[?25l");
    put(paper);
    if (cols != lc || rows != lr) { put("\x1b[2J"); lc = cols; lr = rows; }
    frame(limit ? (double)shown / FPS : clock_now() - start, cols, rows);
    fwrite(out_buf, 1, out_len, stdout);
    fflush(stdout);
    if (++shown >= limit && limit) break;
    rest(1.0 / FPS - (clock_now() - began));
  }
  printf("\x1b[0m\x1b[?25h\r\n");
  free(out_buf);
  return 0;
}
`;
