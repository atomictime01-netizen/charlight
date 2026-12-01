import { minGrid, placeGlyphs, type MaskLayout } from './mask';
import type { GlyphFont } from './glyphs';
import type { TimeFormat } from './time';

export interface QuineOptions {
  aspect: number; // canvas width / height
  layout: Omit<MaskLayout, 'cols' | 'rows'>;
  font: GlyphFont;
  fmt: TimeFormat;
  colors: { bg: string; dim: string; lit: string };
}
export interface Quine { source: string; layout: MaskLayout }

/** Writes the program. The text returned here is exactly the text the program shows. */
function write(o: QuineOptions, layout: MaskLayout): string {
  const ampm = o.fmt.ampm && !o.fmt.h24;
  let sample = '00:00';
  if (o.fmt.seconds) sample += ':00';
  if (ampm) sample += ' AM';
  const p = placeGlyphs(sample, layout, o.font);
  const used = '0123456789' + (layout.stacked ? '' : ':') + (ampm ? (layout.stacked ? 'APM' : 'APM ') : '');
  const glyphs: Record<string, [number, string]> = {};
  for (const ch of used) {
    const g = o.font.glyphs[ch];
    glyphs[ch] = [g.w, g.rows.join('').replace(/#/g, '1').replace(/\./g, '0')];
  }
  const cfg = {
    w: layout.cols, n: layout.rows, p: [p.pw, p.ph], at: p.items.map((i) => [i.x, i.y]), g: glyphs,
    f: [+o.fmt.h24, +o.fmt.seconds, +ampm], c: [o.colors.bg, o.colors.dim, o.colors.lit],
  };
  const split = layout.stacked ? '.replace(/[: ]/g,"")' : '';
  return `(function q(){var c=${JSON.stringify(cfg)},s="("+q+")()",d=document,b=d.body,e=d.querySelector("pre"),z=function(n){return(n<10?"0":"")+n};b.style.cssText="margin:0;min-height:100vh;display:grid;place-items:center;overflow:hidden;background:"+c.c[0];e.style.cssText="margin:0;line-height:1;font-family:monospace;font-size:min("+96/c.w/.6+"vw,"+96/c.n+"vh);color:"+c.c[1];function k(){var t=new Date,h=t.getHours(),x=z(c.f[0]?h:h%12||12)+":"+z(t.getMinutes())+(c.f[1]?":"+z(t.getSeconds()):"")+(c.f[2]?h<12?" AM":" PM":""),o="",i,j,m=[],a=x${split};for(i=0;i<a.length;i++){var g=c.g[a[i]],u=c.at[i],l=g[0]*c.p[0];for(j=0;j<g[1].length*c.p[0]*c.p[1];j++){var X=j%l,Y=(j-X)/l;if(g[1][(Y/c.p[1]|0)*g[0]+(X/c.p[0]|0)]>0)m[(u[1]+Y)*c.w+u[0]+X]=1}}for(i=0;i<s.length;i++){var v=s[i].replace("&","&amp;").replace("<","&lt;");o+=(i&&i%c.w==0?"\\n":"")+(m[i]?"<b style=font-weight:400;color:"+c.c[2]+">"+v+"</b>":v)}e.innerHTML=o}k();setInterval(k,100)})()`;
}

/** The program's length depends on its layout and its layout on its length, so settle them together. */
export function buildQuine(o: QuineOptions): Quine {
  const widest = '00:00' + (o.fmt.seconds ? ':00' : '') + (o.fmt.ampm && !o.fmt.h24 ? ' AM' : '');
  const min = minGrid(widest, o.layout, o.font).cols;
  let layout: MaskLayout = { ...o.layout, cols: 60, rows: 20 };
  let source = write(o, layout);
  for (let i = 0; i < 12; i++) {
    const cols = i < 6 ? Math.max(min, Math.round(Math.sqrt((source.length * o.aspect) / o.layout.cellAspect))) : layout.cols;
    const rows = Math.ceil(source.length / cols);
    if (cols === layout.cols && rows === layout.rows) break;
    layout = { ...o.layout, cols, rows };
    source = write(o, layout);
  }
  return { source, layout };
}

export const quineHtml = (source: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Quine clock</title><body><pre></pre><script>${source}</script></body>`;
