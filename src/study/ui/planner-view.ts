/**
 * Planner tab: dates and to-dos found in your notes, exam date and hours per
 * day, a day-by-day revision plan, and an .ics file for any calendar app.
 * Built locally from your notes, study sheets and weak spots: no AI call,
 * nothing leaves this browser.
 */
import { h } from '../../ui/dom';
import { buildPlan, extractItems, planToIcs, type PlanDay, type Topic } from '../planner';
import { addDays, day } from '../srs';
import { loadLocal, saveLocal } from '../store';
import { loadTopics, weakSpots } from '../weak';
import { download } from './diagram-svg';
import { cachedSheet, noteHash } from './sheet-view';
import type { StudyCtx } from './shell';

interface Settings {
  examDate: string;
  examName: string;
  hours: number;
  noteIds: string[];
}

interface Saved extends Settings {
  plan: PlanDay[];
}

const KEY = 'planner.v1';

function settings(ctx: StudyCtx): Settings {
  const s = loadLocal<Partial<Saved>>(KEY, {}, (v) => Boolean(v && typeof v === 'object'));
  const today = day(new Date());
  const note = ctx.note();
  return {
    examDate: s.examDate && s.examDate > today ? s.examDate : addDays(today, 14),
    examName: s.examName ?? note?.title ?? 'Exam',
    hours: s.hours ?? 2,
    noteIds: s.noteIds?.length ? s.noteIds : note ? [note.id] : [],
  };
}

export function topicsFor(ctx: StudyCtx, noteIds: string[]): Topic[] {
  const notes = ctx.notes().filter((n) => noteIds.includes(n.id));
  const weak = weakSpots(loadTopics());
  const topics: Topic[] = [];
  for (const n of notes) {
    const sheet = cachedSheet(n.id);
    const fresh = sheet && sheet.hash === noteHash(n) ? sheet.sheet : null;
    const terms = fresh ? [...fresh.concepts.map((c) => c.term), ...fresh.processes.map((p) => p.name)].slice(0, 6) : [];
    if (terms.length) for (const t of terms) topics.push({ name: `${t} (${n.title})`, weight: 1, noteTitle: n.title });
    else topics.push({ name: n.title || 'Untitled note', weight: Math.max(1, Math.min(4, n.body.length / 1500)), noteTitle: n.title });
    // Weak spots get extra time.
    for (const w of weak.filter((x) => x.noteId === n.id)) topics.push({ name: `${w.topic} (weak spot)`, weight: 2 + w.misses / 2, noteTitle: n.title });
  }
  return topics;
}

export function renderPlannerTab(ctx: StudyCtx): HTMLElement {
  const s = settings(ctx);
  const saved = loadLocal<Partial<Saved>>(KEY, {}, (v) => Boolean(v && typeof v === 'object'));
  const today = day(new Date());
  const notes = ctx.notes().filter((n) => n.body.trim());
  const found = extractItems(notes.filter((n) => s.noteIds.includes(n.id)), today);
  const examHint = found.find((f) => f.kind === 'exam' && f.date);

  const save = (next: Partial<Saved>) => saveLocal(KEY, { ...saved, ...s, ...next });
  const make = () => {
    const plan = buildPlan({ today, examDate: s.examDate, hoursPerDay: s.hours, topics: topicsFor(ctx, s.noteIds), todos: found.filter((f) => f.date) });
    save({ plan });
    ctx.rerender();
  };

  const form = h('form', { class: 'planner-form', onsubmit: (e: Event) => { e.preventDefault(); make(); } },
    h('label', { class: 'pl-field' }, h('span', { class: 'field-label' }, 'Exam'),
      h('input', { class: 'tag-input', value: s.examName, maxlength: 80, onchange: (e: Event) => save({ examName: (e.target as HTMLInputElement).value }) })),
    h('label', { class: 'pl-field' }, h('span', { class: 'field-label' }, 'Exam date'),
      h('input', { class: 'tag-input', type: 'date', min: addDays(today, 1), value: s.examDate, required: true,
        onchange: (e: Event) => { save({ examDate: (e.target as HTMLInputElement).value }); ctx.rerender(); } }),
      examHint && examHint.date !== s.examDate && h('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: () => { save({ examDate: examHint.date }); ctx.rerender(); } }, `Use ${examHint.date} from your notes`)),
    h('label', { class: 'pl-field' }, h('span', { class: 'field-label' }, 'Hours per day'),
      h('input', { class: 'tag-input', type: 'number', min: 0.5, max: 12, step: 0.5, value: s.hours,
        onchange: (e: Event) => { save({ hours: Number((e.target as HTMLInputElement).value) || 2 }); } })),
    h('fieldset', { class: 'pl-notes' }, h('legend', { class: 'field-label' }, 'Notes to revise'),
      ...notes.map((n) => h('label', { class: 'pl-note' },
        h('input', { type: 'checkbox', checked: s.noteIds.includes(n.id), onchange: (e: Event) => {
          const on = (e.target as HTMLInputElement).checked;
          save({ noteIds: on ? [...s.noteIds, n.id] : s.noteIds.filter((x) => x !== n.id) });
          ctx.rerender();
        } }), h('span', {}, n.title || 'Untitled')))),
    h('button', { class: 'btn btn-primary btn-small', type: 'submit', disabled: !s.noteIds.length }, saved.plan ? 'Rebuild plan' : 'Make my plan'));

  const foundList = h('details', { class: 'pl-found', open: found.length > 0 && found.length < 8 },
    h('summary', {}, `Dates and to-dos found in your notes (${found.length})`),
    found.length
      ? h('ul', {}, ...found.map((f) => h('li', {}, h('span', { class: `pl-kind pl-${f.kind}` }, f.kind === 'exam' ? 'exam' : f.kind === 'todo' ? 'to-do' : 'date'), ' ', f.text,
        f.date ? h('span', { class: 'small muted' }, ` · ${f.date}`) : null, h('span', { class: 'small muted' }, ` · ${f.noteTitle}`))))
      : h('p', { class: 'small muted' }, 'Nothing found. Lines with "TODO", "due", "deadline" or a date (14 Dec, 2026-12-14) show up here.'));

  const plan = saved.plan && saved.examDate === s.examDate ? saved.plan : null;
  const planView = plan && h('article', { class: 'run planner-plan' },
    h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, `${plan.length}-day plan`), h('span', { class: 'badge' }, 'Made on this device')),
    h('ol', { class: 'pl-days' }, ...plan.map((d) => h('li', { class: `pl-day ${d.date === today ? 'is-today' : ''}` },
      h('span', { class: 'pl-date' }, formatDay(d.date, today)),
      d.items.length
        ? h('ul', {}, ...d.items.map((x) => h('li', { class: `pl-item pl-${x.kind}` }, h('span', { class: 'pl-tag' }, x.kind === 'todo' ? 'to-do' : x.kind), ` ${x.title}`, x.hours ? h('span', { class: 'small muted' }, ` · ${x.hours} h`) : null)))
        : h('span', { class: 'small muted' }, 'Rest day')))),
    h('div', { class: 'row gap-s wrap' },
      h('button', { class: 'btn btn-small', onclick: () => download('revision-plan.ics', planToIcs(plan, s.examDate, s.examName), 'text/calendar') }, 'Download calendar (.ics)'),
      h('span', { class: 'small muted' }, 'Opens in Google Calendar, Outlook or Apple Calendar.')));

  return h('div', { class: 'planner-tab' },
    h('p', { class: 'small muted' }, 'Built on this device from your notes, study sheets and weak spots. No AI call, nothing uploaded.'),
    form, foundList, planView);
}

function formatDay(iso: string, today: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const label = new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  return iso === today ? `Today · ${label}` : label;
}
