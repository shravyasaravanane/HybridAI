/**
 * Courses & readiness tab: courses (notes + syllabus checklist + coverage)
 * and a readiness dashboard per course: explainable score with the maths,
 * mastery per topic, revision heatmap, weak topics and "what to do next".
 * Everything here is computed on this device; nothing is uploaded.
 */
import { h } from '../../ui/dom';
import { heatmap, loadActivity } from '../activity';
import { courseCoverage, loadCourses, newCourse, saveCourses, topicsFromText, type Course } from '../courses';
import { nextSteps, readiness, topicMastery } from '../readiness';
import { day, dueCards } from '../srs';
import { loadTopics } from '../weak';
import { loadDeck } from './cards-view';
import { currentSheet } from './sheet-view';
import { setStudyTab, type StudyCtx, type StudyTab } from './shell';
import { openMoreSection } from './more-view';
import { startQuiz } from './quiz-view';

let selected: string | null = null;
let syllabusDraft = '';

function save(courses: Course[], ctx: StudyCtx): void {
  saveCourses(courses);
  ctx.rerender();
}

export function renderCoursesTab(ctx: StudyCtx): HTMLElement {
  const courses = loadCourses();
  const note = ctx.note();
  if (selected && !courses.some((c) => c.id === selected)) selected = null;
  const current = courses.find((c) => c.id === selected) ?? (note ? courses.find((c) => c.noteIds.includes(note.id)) : undefined) ?? courses[0];

  const nameInput = h('input', { class: 'tag-input', placeholder: 'Course name, e.g. OS 301', 'aria-label': 'New course name', maxlength: 60 });
  const add = () => {
    const c = newCourse(nameInput.value);
    if (note) c.noteIds.push(note.id);
    selected = c.id;
    save([...courses, c], ctx);
  };
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });

  return h('div', { class: 'courses-tab' },
    h('div', { class: 'course-chips', role: 'tablist', 'aria-label': 'Courses' },
      ...courses.map((c) => h('button', {
        class: `course-chip ${c === current ? 'is-on' : ''}`, role: 'tab', 'aria-selected': String(c === current),
        onclick: () => { selected = c.id; ctx.rerender(); },
      }, c.name, h('span', { class: 'course-chip-n' }, String(c.noteIds.length))))),
    h('div', { class: 'row gap-s wrap' }, nameInput, h('button', { class: 'btn btn-small btn-primary', onclick: add }, note ? 'New course with this note' : 'New course')),
    current ? renderCourse(ctx, current, courses) : h('div', { class: 'output-empty' },
      h('p', {}, h('strong', {}, 'Group your notes by course.')),
      h('p', { class: 'muted small' }, 'Paste the syllabus to get a topic checklist, see which topics your notes cover, and get an exam-readiness score with the maths shown. Stored in this browser only.')));
}

function go(ctx: StudyCtx, tab: StudyTab, more?: string): void {
  if (more) openMoreSection(more);
  setStudyTab(tab);
  ctx.rerender();
}

function renderCourse(ctx: StudyCtx, course: Course, all: Course[]): HTMLElement {
  const notes = ctx.notes();
  const update = (fn: (c: Course) => void) => { fn(course); save(all, ctx); };
  const cov = courseCoverage(course, notes);
  const stats = Object.values(loadTopics()).filter((t) => course.noteIds.includes(t.noteId));
  const deck = loadDeck().filter((c) => course.noteIds.includes(c.noteId));
  const today = day(new Date());
  const activity = loadActivity();
  const r = readiness({ coverage: cov, stats, cards: deck, activity, today, noteIds: course.noteIds });
  const mastery = topicMastery(stats);
  const weak = mastery.filter((m) => m.total >= 2 && m.mastery < 0.7);
  const daysToExam = course.examDate ? Math.round((Date.parse(course.examDate) - Date.parse(today)) / 86_400_000) : null;
  const note = ctx.note();
  const steps = nextSteps({
    dueCards: dueCards(deck, today).length, weak, uncovered: cov.topics.filter((t) => !t.covered).map((t) => t.topic.text),
    answered: stats.reduce((s, t) => s + t.total, 0), daysToExam, hasSheet: Boolean(note && currentSheet(note)),
  });

  const ring = h('div', { class: 'ready-ring', role: 'img', 'aria-label': `Readiness ${r.score} percent` },
    h('span', { class: 'ready-num' }, `${r.score}`), h('span', { class: 'ready-pct' }, '%'));
  ring.style.setProperty('--p', String(r.score / 100));

  const doStep = (a: string) => {
    if (a === 'cards') go(ctx, 'cards');
    else if (a === 'weak' && note) { void startQuiz(ctx, note, { focus: weak.slice(0, 3).map((w) => w.topic) }); go(ctx, 'quiz'); }
    else if (a === 'quiz') go(ctx, 'quiz');
    else if (a === 'mock') go(ctx, 'mock');
    else if (a === 'night') go(ctx, 'more', 'night');
    else if (a === 'sheet') go(ctx, 'sheet');
    else document.querySelector<HTMLElement>('.syllabus-input')?.focus();
  };

  return h('article', { class: 'course run' },
    h('div', { class: 'run-head' },
      h('input', { class: 'course-name', value: course.name, 'aria-label': 'Course name', maxlength: 60, onchange: (e: Event) => update((c) => { c.name = (e.target as HTMLInputElement).value.trim() || c.name; }) }),
      h('label', { class: 'small' }, 'Exam ', h('input', { class: 'tag-input', type: 'date', value: course.examDate ?? '', onchange: (e: Event) => update((c) => { c.examDate = (e.target as HTMLInputElement).value || undefined; }) })),
      h('button', { class: 'btn btn-small btn-ghost danger', onclick: () => { if (confirm(`Delete the course "${course.name}"? Notes are kept.`)) { selected = null; save(all.filter((c) => c !== course), ctx); } } }, 'Delete')),

    h('section', { class: 'ready', 'aria-label': 'Readiness' },
      ring,
      h('div', { class: 'ready-parts' },
        h('h4', {}, 'Exam readiness', daysToExam !== null && h('span', { class: 'small muted' }, daysToExam >= 0 ? ` · exam in ${daysToExam} day${daysToExam === 1 ? '' : 's'}` : ' · exam date passed')),
        ...r.parts.map((p) => h('div', { class: 'ready-part' },
          h('span', { class: 'ready-label' }, `${p.label} (${Math.round(p.weight * 100)}%)`),
          h('span', { class: 'topic-bar' }, h('span', { style: { width: `${Math.round((p.value ?? 0) * 100)}%` } })),
          h('span', { class: 'small' }, p.value === null ? '—' : `${Math.round(p.value * 100)}%`),
          h('span', { class: 'small muted ready-detail' }, p.detail))),
        h('details', { class: 'ready-maths' }, h('summary', {}, 'Show the maths'), h('code', {}, r.formula),
          h('p', { class: 'small muted' }, 'Parts with no data count as 0. Mastery comes from your quiz and mock-exam answers on this course\'s notes; retention from flashcard boxes; consistency from days you studied.')))),

    steps.length > 0 && h('section', { class: 'next-steps' }, h('h4', {}, 'What to do next'),
      h('ol', {}, ...steps.map((s) => h('li', {}, h('button', { class: 'btn btn-small', onclick: () => doStep(s.action) }, s.label), h('span', { class: 'small muted' }, ` ${s.why}`))))),

    h('section', { class: 'heat' }, h('h4', {}, 'Revision heatmap (12 weeks)'), renderHeatmap(heatmap(activity, today, 12, course.noteIds))),

    mastery.length > 0 && h('section', {}, h('h4', {}, 'Mastery by topic'),
      h('ul', { class: 'weak-list' }, ...mastery.slice(0, 10).map((m) => h('li', { class: 'topic-row' },
        h('span', { class: 'topic-name' }, m.topic),
        h('span', { class: 'topic-bar' }, h('span', { class: m.mastery < 0.7 ? 'is-low' : '', style: { width: `${Math.max(4, Math.round(m.mastery * 100))}%` } })),
        h('span', { class: 'small' }, `${Math.round(m.mastery * 100)}%`))))),

    h('section', {}, h('h4', {}, `Syllabus checklist ${cov.total ? `· ${cov.percent}% covered` : ''}`),
      cov.topics.length > 0 && h('ul', { class: 'syl-list' }, ...cov.topics.map(({ topic, noteIds, covered }) => h('li', { class: covered ? 'is-covered' : '' },
        h('label', {}, h('input', { type: 'checkbox', checked: topic.done, onchange: (e: Event) => update(() => { topic.done = (e.target as HTMLInputElement).checked; }) }), ' ', topic.text),
        h('span', { class: 'small muted' }, noteIds.length ? ` · in ${noteIds.map((id) => notes.find((n) => n.id === id)?.title ?? 'a note').join(', ')}` : topic.done ? ' · ticked' : ' · not in your notes yet'),
        h('button', { class: 'btn btn-small btn-ghost', 'aria-label': `Remove topic ${topic.text}`, onclick: () => update((c) => { c.topics = c.topics.filter((t) => t !== topic); }) }, '×')))),
      h('textarea', { class: 'quiz-short syllabus-input', rows: 4, placeholder: 'Paste your syllabus or topic list (one topic per line; "Week 3: A, B" works too)', value: syllabusDraft, oninput: (e: Event) => { syllabusDraft = (e.target as HTMLTextAreaElement).value; } }),
      h('button', { class: 'btn btn-small', onclick: () => { update((c) => { c.topics = topicsFromText(syllabusDraft, c.topics); }); syllabusDraft = ''; } }, 'Add topics to checklist')),

    h('details', { class: 'fc-list' }, h('summary', {}, `Notes in this course (${course.noteIds.length})`),
      h('ul', { class: 'pl-notes' }, ...notes.filter((n) => n.body.trim()).map((n) => h('li', { class: 'pl-note' },
        h('label', {}, h('input', { type: 'checkbox', checked: course.noteIds.includes(n.id), onchange: (e: Event) => update((c) => {
          const on = (e.target as HTMLInputElement).checked;
          c.noteIds = on ? [...new Set([...c.noteIds, n.id])] : c.noteIds.filter((x) => x !== n.id);
        }) }), ' ', n.title || 'Untitled', n.private ? ' 🔒' : ''))))),
    h('p', { class: 'small muted' }, 'Courses, checklists and scores are stored in this browser only.'));
}

function renderHeatmap(cols: ReturnType<typeof heatmap>): HTMLElement {
  return h('div', { class: 'heatmap', role: 'img', 'aria-label': `Study activity over 12 weeks: ${cols.flat().filter((c) => c.count).length} active days` },
    ...cols.map((col) => h('div', { class: 'heat-col' }, ...col.map((c) => h('span', { class: `heat-cell l${c.level}`, title: `${c.date}: ${c.count} study action${c.count === 1 ? '' : 's'}` })))));
}
