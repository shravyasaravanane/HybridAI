/**
 * Study home: what to do today. Due flashcards, today's plan, readiness per
 * course, "continue where you left off" and the "I have N minutes" session
 * builder. Computed on this device from local study data.
 */
import { h } from '../../ui/dom';
import { loadActivity } from '../activity';
import { courseCoverage, loadCourses } from '../courses';
import { buildSession } from '../local-tools';
import { readiness } from '../readiness';
import { day, dueCards } from '../srs';
import { loadLocal, saveLocal } from '../store';
import { loadTopics, weakSpots } from '../weak';
import type { PlanDay } from '../planner';
import { loadDeck } from './cards-view';
import { openMoreSection } from './more-view';
import { startQuiz } from './quiz-view';
import { currentSheet, generateSheet } from './sheet-view';
import { setStudyTab, type StudyCtx, type StudyTab } from './shell';

const LAST_KEY = 'last.v1';
interface Last { tab: StudyTab; noteTitle: string; at: number }

/** Remembers the last tool used (called by the Study panel when the tab changes). */
export function rememberTab(tab: StudyTab, noteTitle: string): void {
  if (tab === 'home') return;
  saveLocal(LAST_KEY, { tab, noteTitle, at: Date.now() } satisfies Last);
}

const TAB_NAMES: Partial<Record<StudyTab, string>> = { courses: 'Courses', sheet: 'Study sheet', quiz: 'Quiz', mock: 'Mock exam', chat: 'Chat', diagram: 'Diagrams', cards: 'Flashcards', planner: 'Planner', more: 'More tools' };
let minutes = 25;

export function renderHomeTab(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const today = day(new Date());
  const deck = loadDeck();
  const due = dueCards(deck, today);
  const plan = loadLocal<{ plan?: PlanDay[] }>('planner.v1', {}, (v) => Boolean(v && typeof v === 'object')).plan ?? [];
  const todayPlan = plan.find((d) => d.date === today);
  const courses = loadCourses();
  const notes = ctx.notes();
  const stats = Object.values(loadTopics());
  const activity = loadActivity();
  const last = loadLocal<Last | null>(LAST_KEY, null, (v) => Boolean(v && typeof v === 'object' && 'tab' in (v as object)));
  const weak = weakSpots(loadTopics(), note.id).map((w) => w.topic);
  const go = (tab: StudyTab, more?: string) => { if (more) openMoreSection(more); setStudyTab(tab); ctx.rerender(); };
  const session = buildSession({ minutes, dueCards: due.length, weakTopics: weak, hasSheet: Boolean(currentSheet(note)) });
  const run = (kind: string) => {
    if (kind === 'cards') go('cards');
    else if (kind === 'weak-quiz') { void startQuiz(ctx, note, { focus: weak.slice(0, 3), count: 5 }); go('quiz'); }
    else if (kind === 'quiz') { void startQuiz(ctx, note, { count: 5 }); go('quiz'); }
    else if (kind === 'sheet') { if (!currentSheet(note)) void generateSheet(ctx, note, 'quick'); go('sheet'); }
    else go('more', 'recall');
  };

  return h('div', { class: 'home' },
    h('div', { class: 'home-grid' },
      h('section', { class: 'home-card' }, h('h4', {}, 'Due today'),
        h('p', { class: 'home-big' }, String(due.length)), h('p', { class: 'small muted' }, `flashcard${due.length === 1 ? '' : 's'} across all notes`),
        h('button', { class: 'btn btn-small btn-primary', disabled: !due.length, onclick: () => go('cards') }, 'Review now')),
      h('section', { class: 'home-card' }, h('h4', {}, "Today's plan"),
        todayPlan?.items.length
          ? h('ul', { class: 'home-list' }, ...todayPlan.items.slice(0, 4).map((x) => h('li', {}, `${x.title}${x.hours ? ` · ${x.hours} h` : ''}`)))
          : h('p', { class: 'small muted' }, plan.length ? 'Nothing planned today.' : 'No plan yet.'),
        h('button', { class: 'btn btn-small', onclick: () => go('planner') }, plan.length ? 'Open planner' : 'Make a plan')),
      h('section', { class: 'home-card' }, h('h4', {}, 'Continue'),
        last ? h('p', { class: 'small' }, `${TAB_NAMES[last.tab] ?? last.tab} · ${last.noteTitle || 'a note'}`) : h('p', { class: 'small muted' }, 'Nothing yet: start with a study sheet.'),
        h('button', { class: 'btn btn-small', onclick: () => go(last?.tab ?? 'sheet') }, last ? `Back to ${TAB_NAMES[last.tab] ?? 'it'}` : 'Make a study sheet'))),
    courses.length > 0 && h('section', { class: 'home-courses' }, h('h4', {}, 'Readiness by course'),
      ...courses.map((c) => {
        const r = readiness({ coverage: courseCoverage(c, notes), stats: stats.filter((t) => c.noteIds.includes(t.noteId)), cards: deck.filter((d) => c.noteIds.includes(d.noteId)), activity, today, noteIds: c.noteIds });
        return h('button', { class: 'home-course', onclick: () => go('courses') },
          h('span', { class: 'home-course-name' }, c.name),
          h('span', { class: 'topic-bar' }, h('span', { class: r.score < 50 ? 'is-low' : '', style: { width: `${r.score}%` } })),
          h('span', { class: 'small' }, `${r.score}%`));
      })),
    h('section', { class: 'home-session' },
      h('h4', {}, 'I have ', h('input', { class: 'tag-input mins', type: 'number', min: 5, max: 180, step: 5, value: minutes, 'aria-label': 'Minutes available',
        onchange: (e: Event) => { minutes = Math.max(5, Math.min(180, Number((e.target as HTMLInputElement).value) || 25)); ctx.rerender(); } }), ' minutes'),
      h('ol', { class: 'session-list' }, ...session.map((b) => h('li', {},
        h('span', { class: 'session-min' }, `${b.minutes} min`), h('span', {}, b.label),
        h('button', { class: 'btn btn-small', onclick: () => run(b.kind) }, 'Start')))),
      h('p', { class: 'small muted' }, 'Built on this device from your due cards, weak spots and this note.')));
}
