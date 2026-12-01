/** Small form controls that read and write one value each. */
export interface Control { el: HTMLElement; sync: () => void }
type Show = () => boolean;

let uid = 0;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}

export interface Bind<T> { get: () => T; set: (v: T) => void; show?: Show }
const withShow = (el: HTMLElement, show: Show | undefined, sync: () => void): Control => ({
  el, sync: () => { el.hidden = show ? !show() : false; if (!el.hidden) sync(); },
});

export function slider(label: string, b: Bind<number>, min: number, max: number, step: number, fmt: (v: number) => string = String): Control {
  const id = `c${uid++}`;
  const input = h('input', { type: 'range', id, min: String(min), max: String(max), step: String(step) });
  const out = h('output', { for: id });
  input.addEventListener('input', () => b.set(+input.value));
  const el = h('div', { class: 'row range' }, h('label', { for: id }, label), out, input);
  return withShow(el, b.show, () => {
    const v = b.get();
    input.value = String(v);
    out.textContent = fmt(v);
    input.setAttribute('aria-valuetext', fmt(v));
    input.style.setProperty('--p', `${((v - min) / (max - min)) * 100}%`);
  });
}

export function choice<T extends string>(label: string, b: Bind<T>, options: readonly (readonly [T, string])[]): Control {
  const name = `c${uid++}`;
  const inputs = options.map(([v, text]) => {
    const i = h('input', { type: 'radio', name, value: v });
    i.addEventListener('change', () => b.set(v));
    return { i, el: h('label', {}, i, h('span', {}, text)) };
  });
  const el = h('fieldset', { class: 'row choice' }, h('legend', {}, label), h('div', { class: 'seg' }, ...inputs.map((x) => x.el)));
  return withShow(el, b.show, () => { for (const { i } of inputs) i.checked = i.value === b.get(); });
}

export function select<T extends string>(label: string, b: Bind<T>, options: () => readonly (readonly [T, string])[], wide = false): Control {
  const id = `c${uid++}`;
  const s = h('select', { id });
  let last = '';
  s.addEventListener('change', () => b.set(s.value as T));
  const el = h('div', { class: wide ? 'row wide' : 'row line' }, h('label', { for: id }, label), s);
  return withShow(el, b.show, () => {
    const o = options(), key = JSON.stringify(o);
    if (key !== last) { last = key; s.replaceChildren(...o.map(([v, t]) => h('option', { value: v }, t))); }
    s.value = b.get();
  });
}

export function toggle(label: string, b: Bind<boolean>): Control {
  const i = h('input', { type: 'checkbox', role: 'switch' });
  i.addEventListener('change', () => b.set(i.checked));
  const el = h('label', { class: 'row line switch' }, h('span', {}, label), i);
  return withShow(el, b.show, () => { i.checked = b.get(); });
}

export function color(label: string, b: Bind<string>): Control {
  const id = `c${uid++}`;
  const i = h('input', { type: 'color', id });
  i.addEventListener('input', () => b.set(i.value));
  const el = h('div', { class: 'row line' }, h('label', { for: id }, label), i);
  return withShow(el, b.show, () => { i.value = b.get(); });
}

export function text(label: string, b: Bind<string>, o: { rows?: number; max: number; hint?: string }): Control {
  const id = `c${uid++}`;
  const t = o.rows
    ? h('textarea', { id, rows: String(o.rows), maxlength: String(o.max), spellcheck: 'false' })
    : h('input', { id, type: 'text', maxlength: String(o.max), spellcheck: 'false' });
  t.addEventListener('input', () => b.set(t.value));
  const el = h('div', { class: 'row' }, h('label', { for: id }, label), t);
  if (o.hint) el.append(h('p', { class: 'hint' }, o.hint));
  return withShow(el, b.show, () => { if (t.value !== b.get()) t.value = b.get(); });
}

/** lazy waits until the box is left or Enter is pressed, so half-typed numbers are never used. */
export function number(label: string, b: Bind<number>, min: number, max: number, lazy = false): Control {
  const id = `c${uid++}`;
  const i = h('input', { id, type: 'number', min: String(min), max: String(max), step: '1', inputmode: 'numeric' });
  const commit = () => {
    const v = Math.round(+i.value);
    if (i.value !== '' && Number.isFinite(v)) b.set(Math.min(max, Math.max(min, v)));
  };
  i.addEventListener('input', () => { if (!lazy && +i.value >= min && +i.value <= max) commit(); });
  i.addEventListener('change', () => { commit(); i.value = String(b.get()); });
  i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { commit(); i.value = String(b.get()); } });
  i.addEventListener('blur', () => { i.value = String(b.get()); });
  const el = h('div', { class: 'row line' }, h('label', { for: id }, label), i);
  return withShow(el, b.show, () => { if (document.activeElement !== i || +i.value !== b.get()) i.value = String(b.get()); });
}

export function custom(el: HTMLElement, sync: () => void = () => {}, show?: Show): Control {
  return withShow(el, show, sync);
}

export function section(title: string, ...items: Control[]): Control {
  const el = h('section', { class: 'group' }, h('h3', {}, title), ...items.map((i) => i.el));
  return { el, sync: () => { items.forEach((i) => i.sync()); el.hidden = items.every((i) => i.el.hidden); } };
}
