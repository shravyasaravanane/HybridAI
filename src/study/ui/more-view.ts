/**
 * "More" tab: smaller student tools, one per section.
 */
import { h } from '../../ui/dom';
import { segmented, type StudyCtx } from './shell';
import { renderCheatSection } from './cheat-view';
import { renderGlossarySection } from './glossary-view';
import { renderPomodoroSection } from './pomodoro-view';
import { renderExplainSection } from './explain-view';
import { renderFeynmanSection } from './feynman-view';
import { renderNightSection } from './night-view';
import { renderProblemsSection } from './problems-view';

export interface MoreSection {
  id: string;
  label: string;
  render: (ctx: StudyCtx) => HTMLElement;
}

export const moreSections: MoreSection[] = [
  { id: 'night', label: 'Night before', render: renderNightSection },
  { id: 'feynman', label: 'Feynman', render: renderFeynmanSection },
  { id: 'explain', label: 'Explain this', render: renderExplainSection },
  { id: 'cheat', label: 'Cheat sheet', render: renderCheatSection },
  { id: 'glossary', label: 'Glossary', render: renderGlossarySection },
  { id: 'problems', label: 'Practice', render: renderProblemsSection },
  { id: 'pomodoro', label: 'Pomodoro', render: renderPomodoroSection },
];

let active = 'explain';

export function openMoreSection(id: string): void {
  active = id;
}

export function renderMoreTab(ctx: StudyCtx): HTMLElement {
  const sec = moreSections.find((s) => s.id === active) ?? moreSections[0];
  return h('div', { class: 'more-tab' },
    moreSections.length > 1 && segmented('Study tools', moreSections.map((s) => [s.id, s.label] as [string, string]), sec.id, (id) => { active = id; ctx.rerender(); }),
    sec.render(ctx));
}
