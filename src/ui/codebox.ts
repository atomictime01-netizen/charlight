import { h } from './controls';

/** Read-only code with line numbers. Lines are never wrapped: long ones scroll sideways. */
export function codeBox(label: string) {
  const nums = h('pre', { class: 'nums', 'aria-hidden': 'true' });
  const body = h('pre', { class: 'src', tabindex: '0', role: 'region', 'aria-label': label });
  const el = h('div', { class: 'codebox' }, nums, body);
  let shown = '';
  const set = (text: string) => {
    if (text === shown) return;
    shown = text;
    body.textContent = text;
    nums.textContent = Array.from({ length: text.split('\n').length }, (_, i) => i + 1).join('\n');
    body.scrollTop = 0;
  };
  body.addEventListener('scroll', () => { nums.scrollTop = body.scrollTop; });
  return { el, set };
}
