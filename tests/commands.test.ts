import { describe, expect, it } from 'vitest';
import { filterCommands, isPaletteShortcut, scoreCommand } from '../src/ui/commands';

const cmds = [
  { label: 'Summarize', keywords: ['tldr', 'bullets'] },
  { label: 'Action items', keywords: ['todo', 'checklist'] },
  { label: 'Compare on-device vs cloud', keywords: ['race'] },
  { label: 'Switch to Cloud mode', keywords: ['gemini', 'mode'] },
  { label: 'Switch to Local mode', keywords: ['on-device', 'nano', 'mode'] },
  { label: 'Open Insights', keywords: ['stats', 'log'] },
  { label: 'Open Offline guide', keywords: ['airplane'] },
  { label: 'New note', keywords: ['create'] },
];
const labels = (q: string) => filterCommands(cmds, q).map((c) => c.label);

describe('command palette matching', () => {
  it('shows everything for an empty query, in order', () => {
    expect(labels('')).toEqual(cmds.map((c) => c.label));
    expect(labels('')).toHaveLength(cmds.length);
  });

  it('ranks prefix and word matches first', () => {
    expect(labels('sum')[0]).toBe('Summarize');
    expect(labels('ins')[0]).toBe('Open Insights');
    expect(labels('cloud')[0]).toBe('Switch to Cloud mode');
  });

  it('finds commands by keyword and by several words', () => {
    expect(labels('todo')).toEqual(['Action items']);
    expect(labels('airplane')).toEqual(['Open Offline guide']);
    expect(labels('nano')).toEqual(['Switch to Local mode']);
    expect(labels('mode cloud')[0]).toBe('Switch to Cloud mode');
  });

  it('allows loose typing (subsequence) but rejects nonsense', () => {
    expect(labels('smrz')).toEqual(['Summarize']);
    expect(labels('xyzzy')).toEqual([]);
    expect(scoreCommand({ label: 'Summarize' }, 'Summarize')).toBeGreaterThan(scoreCommand({ label: 'Summarize' }, 'sum'));
  });

  it('opens with Ctrl+K or Cmd+K only', () => {
    expect(isPaletteShortcut({ key: 'k', ctrlKey: true, metaKey: false })).toBe(true);
    expect(isPaletteShortcut({ key: 'K', ctrlKey: false, metaKey: true })).toBe(true);
    expect(isPaletteShortcut({ key: 'k', ctrlKey: false, metaKey: false })).toBe(false);
    expect(isPaletteShortcut({ key: 'k', ctrlKey: true, metaKey: false, shiftKey: true })).toBe(false);
  });
});
