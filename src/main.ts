import '@fontsource-variable/newsreader/wght.css';
import '@fontsource-variable/instrument-sans/wght.css';
import './fonts';
import './style.css';
import { decode } from './state';
import { Studio } from './ui/studio';
import { startFog } from './ui/fog';

const root = document.getElementById('studio')!;
const shared = location.hash.length > 4;
const state = decode(location.hash);
if (!shared) state.tab = 'anim';
const studio = new Studio(root, state);
startFog(document.getElementById('fog') as HTMLCanvasElement);

if (shared) root.scrollIntoView({ block: 'center' });
window.addEventListener('hashchange', () => { if (location.hash.length > 4) studio.replace(decode(location.hash)); });
for (const el of document.querySelectorAll<HTMLElement>('[data-open]')) {
  el.addEventListener('click', (e) => {
    e.preventDefault();
    studio.setTab(el.dataset.open as 'clock' | 'anim' | 'video');
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    root.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    root.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus({ preventScroll: true });
  });
}
if (import.meta.env.DEV) (window as unknown as { studio: Studio }).studio = studio;
