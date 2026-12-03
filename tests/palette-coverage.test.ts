import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { moreSections } from '../src/study/ui/more-view';
import { studyTabs } from '../src/study/ui/tabs';

const main = new TextDecoder().decode(readFileSync('src/main.ts'));

describe('command palette covers every tool', () => {
  it('generates a command for every Study tab and every More tool, with search words for each', () => {
    expect(main).toMatch(/\.\.\.studyTabs\.map\(\(t\): Command =>/);
    expect(main).toMatch(/\.\.\.moreSections\.map\(\(m\): Command =>/);
    const block = main.slice(main.indexOf('const STUDY_KEYWORDS'), main.indexOf('function paletteCommands'));
    const keys = new Set([...block.matchAll(/\b([a-z0-9]+): \[/g)].map((m) => m[1]));
    const ids = [...studyTabs.map((t) => t.id), ...moreSections.map((m) => m.id)];
    expect(ids.filter((id) => !keys.has(id))).toEqual([]);
    expect(ids.length).toBeGreaterThanOrEqual(29); // 10 Study tabs + 19 More tools
  });

  it('also has the theme actions and the theme shortcut', () => {
    expect(main).toMatch(/id: `theme-\$\{p\}`/);
    expect(main).toMatch(/isThemeShortcut\(e\)/);
  });
});
