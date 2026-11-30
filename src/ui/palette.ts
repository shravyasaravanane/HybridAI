/** Command palette UI (Ctrl/Cmd+K): accessible combobox + listbox, keyboard first. */
import { h } from './dom';
import { filterCommands, type Command } from './commands';

let open: HTMLElement | null = null;

export function isPaletteOpen(): boolean {
  return Boolean(open);
}

export function closePalette(): void {
  open?.remove();
  open = null;
}

export function openPalette(getCommands: () => Command[]): void {
  if (open) return closePalette();
  const previous = document.activeElement as HTMLElement | null;
  const commands = getCommands();
  let shown = commands;
  let active = 0;

  const input = h('input', {
    class: 'cp-input', type: 'text', placeholder: 'Type a command… (summarize, cloud, offline, insights)',
    role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'cp-list', 'aria-autocomplete': 'list', 'aria-label': 'Command',
  });
  const list = h('ul', { class: 'cp-list', id: 'cp-list', role: 'listbox', 'aria-label': 'Commands' });

  const run = (c: Command | undefined) => {
    if (!c || c.disabledReason) return;
    close();
    c.run();
  };
  const render = () => {
    list.replaceChildren(...(shown.length ? shown.map((c, i) =>
      h('li', {
        id: `cp-${c.id}`, role: 'option', class: `cp-item${i === active ? ' is-active' : ''}${c.disabledReason ? ' is-disabled' : ''}`,
        'aria-selected': String(i === active), 'aria-disabled': c.disabledReason ? 'true' : undefined,
        onmousemove: () => { if (active !== i) { active = i; render(); } },
        onclick: () => run(c),
      }, h('span', { class: 'cp-label' }, c.label), h('span', { class: 'cp-hint' }, c.disabledReason ?? c.hint ?? ''))) : [h('li', { class: 'cp-empty', role: 'presentation' }, 'No matching command')]));
    input.setAttribute('aria-activedescendant', shown[active] ? `cp-${shown[active].id}` : '');
    list.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { shown = filterCommands(commands, input.value); active = 0; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(shown.length - 1, active + 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(shown[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });

  const close = () => { closePalette(); previous?.focus?.(); };
  const dialog = h('div', { class: 'cp', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Command palette' },
    h('div', { class: 'cp-head' }, h('span', { class: 'sticker sticker-lime' }, 'Ctrl / ⌘ K'), input), list,
    h('p', { class: 'cp-foot small muted' }, '↑ ↓ to move · Enter to run · Esc to close'));
  open = h('div', { class: 'cp-backdrop', onclick: (e: Event) => { if (e.target === open) close(); } }, dialog);
  document.body.append(open);
  render();
  input.focus();
}
