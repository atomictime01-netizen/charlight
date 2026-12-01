import maskSource from './engine/mask.ts?raw';

const DONUT = `// a donut, one ring of points at a time
#include <math.h>
#include <stdio.h>
#include <string.h>

int main(void) {
  float spinX = 0, spinZ = 0;
  for (;;) {
    char screen[22][81];
    float depth[22][80] = {{0}};
    memset(screen, ' ', sizeof screen);
    for (float ring = 0; ring < 6.28; ring += 0.07)
      for (float turn = 0; turn < 6.28; turn += 0.02) {
        float cr = cos(ring), sr = sin(ring);
        float ct = cos(turn), st = sin(turn);
        float r = 2 + cr;
        float x = r * ct, y = r * st, z = sr;
        float y1 = y * cos(spinX) - z * sin(spinX);
        float z1 = y * sin(spinX) + z * cos(spinX);
        float x2 = x * cos(spinZ) - y1 * sin(spinZ);
        float y2 = x * sin(spinZ) + y1 * cos(spinZ);
        float near = 1 / (z1 + 5);
        int col = 40 + 30 * near * x2;
        int row = 11 + 15 * near * y2;
        float light = ct * cr * sin(spinZ) - cr * st * sin(spinX);
        if (row < 0 || row > 21 || col < 0 || col > 79) continue;
        if (near > depth[row][col]) {
          depth[row][col] = near;
          int shade = light > 0 ? (int)(light * 8) : 0;
          screen[row][col] = ".,-~:;=!*#$@"[shade];
        }
      }
    printf("\\x1b[H");
    for (int i = 0; i < 22; i++) {
      screen[i][80] = 0;
      puts(screen[i]);
    }
    spinX += 0.04;
    spinZ += 0.02;
  }
}`;

const CSS = `.clock{display:grid;place-items:center;font:700 12px/1 monospace;color:#3a414d;background:#0d0f12}
.clock b{color:#fff4d6;text-shadow:0 0 12px #ffb454}
.clock[data-tick]::after{content:attr(data-tick);opacity:0;animation:blink 1s steps(2,end) infinite}
@keyframes blink{from{opacity:1}to{opacity:0}}
@media(max-width:600px){.clock{font-size:9px;padding:2rem 1rem;letter-spacing:-.02em}}
@supports(color:oklch(0.7 0.1 80)){.clock b{color:oklch(0.95 0.05 90)}}`;

export type SampleName = 'site' | 'donut' | 'css' | 'custom';
export const sample = (name: SampleName, custom: string): string =>
  name === 'donut' ? DONUT : name === 'css' ? CSS : name === 'custom' ? custom : maskSource;
