import { minGrid, placeGlyphs, type MaskLayout } from './mask';
import type { GlyphFont } from './glyphs';
import type { TimeFormat } from './time';

export interface QuineOptions {
  aspect: number; // canvas width / height
  layout: Omit<MaskLayout, 'cols' | 'rows'>;
  font: GlyphFont;
  fmt: TimeFormat;
  /** countdown and stopwatch start when the page opens; total is the countdown length in ms */
  mode?: 'clock' | 'countdown' | 'stopwatch';
  total?: number;
  colors: { bg: string; dim: string; lit: string };
}
export interface Quine { source: string; layout: MaskLayout }

/** The longest time the program can show: the layout is sized for it. */
export const widestText = (o: Pick<QuineOptions, 'mode' | 'fmt'>) => (o.mode ?? 'clock') !== 'clock' ? '00:00:00'
  : '00:00' + (o.fmt.seconds ? ':00' : '') + (o.fmt.ampm && !o.fmt.h24 ? ' AM' : '');

/**
 * Text that runs as nothing, used to bring the program to an exact length.
 * It has no spaces, so digits drawn over it have no holes.
 */
function filler(n: number): string {
  if (n < 4) return ';'.repeat(n);
  const words = 'this-text-is-the-program-that-draws-it-';
  return '/*' + words.repeat(Math.ceil(n / words.length)).slice(0, n - 4) + '*/';
}

/** Writes the program. The text returned here is exactly the text the program shows. */
function write(o: QuineOptions, layout: MaskLayout, pad = 0): string {
  const mode = o.mode ?? 'clock';
  const ampm = mode === 'clock' && o.fmt.ampm && !o.fmt.h24;
  const sample = widestText(o);
  const p = placeGlyphs(sample, layout, o.font);
  const used = '0123456789' + (layout.stacked ? '' : ':') + (ampm ? (layout.stacked ? 'APM' : 'APM ') : '');
  const glyphs: Record<string, [number, string]> = {};
  for (const ch of used) {
    const g = o.font.glyphs[ch];
    glyphs[ch] = [g.w, g.rows.join('').replace(/#/g, '1').replace(/\./g, '0')];
  }
  const cfg = {
    w: layout.cols, n: layout.rows, p: [p.pw, p.ph], at: p.items.map((i) => [i.x, i.y]), g: glyphs,
    f: mode === 'clock' ? [+o.fmt.h24, +o.fmt.seconds, +ampm] : undefined,
    d: mode === 'countdown' ? Math.max(0, Math.round(o.total ?? 0)) : undefined,
    c: [o.colors.bg, o.colors.dim, o.colors.lit],
  };
  const split = layout.stacked ? '.replace(/[: ]/g,"")' : '';
  // The timers mirror formatDuration and hiddenPart: hours stop at 99, a finished countdown flashes for six seconds.
  const hms = 'z(t/3600|0)+":"+z((t/60|0)%60)+":"+z(t%60)';
  const start = mode === 'clock' ? '' : ',T=+new Date';
  const read = mode === 'clock'
    ? 'var t=new Date,h=t.getHours(),x=z(c.f[0]?h:h%12||12)+":"+z(t.getMinutes())+(c.f[1]?":"+z(t.getSeconds()):"")+(c.f[2]?h<12?" AM":" PM":"")'
    : mode === 'countdown'
      ? `var r=new Date-T,t=Math.min(359999,Math.ceil(Math.max(0,c.d-r)/1e3)),x=r<c.d||r>=c.d+6e3||(r-c.d)/400%2<1?${hms}:""`
      : `var r=new Date-T,t=Math.min(359999,r/1e3|0),x=${hms}`;
  return `(function q(){var c=${JSON.stringify(cfg)},s="("+q+")()",d=document,b=d.body,e=d.querySelector("pre"),z=function(n){return(n<10?"0":"")+n}${start};b.style.cssText="margin:0;min-height:100vh;display:grid;place-items:center;overflow:hidden;background:"+c.c[0];e.style.cssText="margin:0;line-height:1;font-family:monospace;font-size:min("+96/c.w/.6+"vw,"+96/c.n+"vh);color:"+c.c[1];function k(){${read},o="",i,j,m=[],a=x${split};for(i=0;i<a.length;i++){var g=c.g[a[i]],u=c.at[i],l=g[0]*c.p[0];for(j=0;j<g[1].length*c.p[0]*c.p[1];j++){var X=j%l,Y=(j-X)/l;if(g[1][(Y/c.p[1]|0)*g[0]+(X/c.p[0]|0)]>0)m[(u[1]+Y)*c.w+u[0]+X]=1}}for(i=0;i<s.length;i++){var v=s[i].replace("&","&amp;").replace("<","&lt;");o+=(i&&i%c.w==0?"\\n":"")+(m[i]?"<b style=font-weight:400;color:"+c.c[2]+">"+v+"</b>":v)}e.innerHTML=o}k();setInterval(k,100)${filler(pad)}})()`;
}

/**
 * The program's length depends on its layout and its layout on its length, so settle them together.
 * The grid is never smaller than the digits need, and the program is padded to fill it exactly,
 * so every lit cell has a character under it.
 */
export function buildQuine(o: QuineOptions): Quine {
  const min = minGrid(widestText(o), o.layout, o.font);
  const grid = (cols: number, rows: number): MaskLayout => ({ ...o.layout, cols, rows });
  let layout = grid(60, 20);
  let length = write(o, layout).length;
  for (let i = 0; i < 12; i++) {
    const wanted = Math.round(Math.sqrt((length * o.aspect) / o.layout.cellAspect));
    const cols = i < 6 ? Math.max(min.cols, Math.min(wanted, Math.floor(length / min.rows))) : layout.cols;
    const rows = Math.max(min.rows, Math.ceil(length / cols));
    if (cols === layout.cols && rows === layout.rows) break;
    layout = grid(cols, rows);
    length = write(o, layout).length;
  }
  while (length > layout.cols * layout.rows) {
    layout = grid(layout.cols, layout.rows + 1);
    length = write(o, layout).length;
  }
  return { source: write(o, layout, layout.cols * layout.rows - length), layout };
}

export const quineHtml = (source: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Quine clock</title><body><pre></pre><script>${source}</script></body>`;
