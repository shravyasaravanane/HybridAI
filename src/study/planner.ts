/**
 * Exam planner: pulls dates and to-dos out of the student's notes (locally,
 * with plain pattern rules, so nothing is invented and it works offline),
 * builds a day-by-day revision plan up to the exam, and exports it as an
 * .ics calendar file. Pure and unit-tested.
 */
import { addDays } from './srs';
import { hashText } from './text';

export interface NoteRef {
  id: string;
  title: string;
  body: string;
}

export interface Found {
  noteId: string;
  noteTitle: string;
  text: string;
  /** "YYYY-MM-DD" when the line has a recognisable date. */
  date?: string;
  kind: 'todo' | 'exam' | 'date';
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const validDay = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(y, m, 0).getDate();

/**
 * Finds a date in a line: 2026-12-14, 14 Dec 2026, Dec 14, 14th December.
 * Without a year, the next such date on or after today is used.
 */
export function findDate(line: string, today: string): string | undefined {
  const [ty] = today.split('-').map(Number);
  const isoM = line.match(/\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/);
  if (isoM) {
    const [y, m, d] = [Number(isoM[1]), Number(isoM[2]), Number(isoM[3])];
    return validDay(y, m, d) ? iso(y, m, d) : undefined;
  }
  const dm = line.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\.?(?:,?\\s+(20\\d\\d))?\\b`, 'i'));
  const md = line.match(new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?\\b`, 'i'));
  let d: number | undefined, m: number | undefined, y: number | undefined;
  if (dm) [d, m, y] = [Number(dm[1]), MONTHS.indexOf(dm[2].slice(0, 3).toLowerCase()) + 1, dm[3] ? Number(dm[3]) : undefined];
  else if (md) [m, d, y] = [MONTHS.indexOf(md[1].slice(0, 3).toLowerCase()) + 1, Number(md[2]), md[3] ? Number(md[3]) : undefined];
  if (!d || !m) return undefined;
  if (y) return validDay(y, m, d) ? iso(y, m, d) : undefined;
  for (const year of [ty, ty + 1]) {
    if (validDay(year, m, d) && iso(year, m, d) >= today) return iso(year, m, d);
  }
  return undefined;
}

const TODO_RE = /^\s*(?:[-*•]\s*)?(?:\[ \]|todo\b|to-do\b|to do\b)|\b(?:due|deadline|submit|hand in|redo|revise|finish|complete|book|ask the)\b/i;
const EXAM_RE = /\b(?:exam|midterm|mid-term|final|quiz|test|viva)\b/i;

/** Dates and to-dos found in the notes, in note order. */
export function extractItems(notes: NoteRef[], today: string): Found[] {
  const out: Found[] = [];
  for (const n of notes) {
    for (const raw of n.body.split('\n')) {
      const line = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim();
      if (line.length < 4) continue;
      const date = findDate(line, today);
      const todo = TODO_RE.test(raw);
      const exam = EXAM_RE.test(line);
      if (!todo && !(date && date >= today)) continue;
      out.push({ noteId: n.id, noteTitle: n.title, text: line.slice(0, 160), date, kind: exam && date ? 'exam' : todo ? 'todo' : 'date' });
    }
  }
  return out;
}

export interface Topic {
  name: string;
  /** Higher = needs more time (weak spots, many cards due, long note). */
  weight: number;
  noteTitle?: string;
}

export interface PlanItem {
  kind: 'learn' | 'review' | 'todo' | 'final';
  title: string;
  hours: number;
}

export interface PlanDay {
  date: string;
  items: PlanItem[];
}

export interface PlanInput {
  today: string;
  examDate: string;
  hoursPerDay: number;
  topics: Topic[];
  todos: Found[];
}

/**
 * Day-by-day plan: each topic is learned once (heaviest first), then
 * revisited with spacing; the day before the exam is a full review and a
 * practice quiz; dated to-dos land on their day. Never more than the hours
 * per day the student chose.
 */
export function buildPlan(p: PlanInput): PlanDay[] {
  const days: PlanDay[] = [];
  for (let d = p.today; d < p.examDate && days.length < 120; d = addDays(d, 1)) days.push({ date: d, items: [] });
  if (!days.length) return [];
  const hours = Math.min(12, Math.max(0.5, p.hoursPerDay));
  const studyDays = days.length > 1 ? days.slice(0, -1) : days;
  const finalDay = days.length > 1 ? days[days.length - 1] : null;

  const topics = [...p.topics].filter((t) => t.name.trim()).sort((a, b) => b.weight - a.weight);
  const total = studyDays.length * hours;
  const weightSum = topics.reduce((s, t) => s + Math.max(0.1, t.weight), 0) || 1;
  // Sessions of at most 1 hour (or the daily budget if smaller).
  const block = Math.min(1, hours);
  const queue: PlanItem[] = [];
  const reviews: PlanItem[] = [];
  for (const t of topics) {
    const share = Math.max(block, Math.round(((total * Math.max(0.1, t.weight)) / weightSum) / block) * block);
    const n = Math.max(1, Math.round(share / block));
    queue.push({ kind: 'learn', title: t.name, hours: block });
    for (let i = 1; i < n; i++) reviews.push({ kind: 'review', title: t.name, hours: block });
  }
  // Interleave: first passes, then reviews spread out (spacing).
  const sessions = [...queue, ...reviews];
  let di = 0;
  const used = new Map<string, number>();
  for (const s of sessions) {
    let guard = 0;
    while (guard++ < studyDays.length && (used.get(studyDays[di].date) ?? 0) + s.hours > hours + 1e-9) di = (di + 1) % studyDays.length;
    if ((used.get(studyDays[di].date) ?? 0) + s.hours > hours + 1e-9) break; // no room left anywhere
    // Avoid the same topic twice on one day when possible.
    if (studyDays[di].items.some((x) => x.title === s.title) && studyDays.length > 1) di = (di + 1) % studyDays.length;
    if ((used.get(studyDays[di].date) ?? 0) + s.hours > hours + 1e-9) continue;
    studyDays[di].items.push(s);
    used.set(studyDays[di].date, (used.get(studyDays[di].date) ?? 0) + s.hours);
    di = (di + 1) % studyDays.length;
  }
  for (const t of p.todos) {
    const day = days.find((d) => d.date === t.date);
    if (day) day.items.unshift({ kind: 'todo', title: t.text, hours: 0 });
  }
  if (finalDay) finalDay.items.push({ kind: 'final', title: 'Full review: study sheets, due flashcards and one practice quiz', hours });
  return days;
}

// ---------------------------------------------------------------------------
// .ics export (RFC 5545): all-day events, escaped text, folded lines, CRLF
// ---------------------------------------------------------------------------

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = (d: string) => d.replace(/-/g, '');

/**
 * Folds lines longer than 75 octets (UTF-8 bytes, so Tamil or Hindi titles
 * fold correctly); continuation lines start with a space. Never splits a character.
 */
export function fold(line: string): string {
  const bytes = (ch: string) => new TextEncoder().encode(ch).length;
  const out: string[] = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const b = bytes(ch);
    if (size + b > 75) {
      out.push(cur);
      cur = ' ';
      size = 1;
    }
    cur += ch;
    size += b;
  }
  out.push(cur);
  return out.join('\r\n');
}

export function planToIcs(plan: PlanDay[], examDate: string, examTitle: string, stamp: Date = new Date()): string {
  const dtstamp = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tandem Notes//Exam planner//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  const event = (date: string, summary: string, description: string) => {
    lines.push('BEGIN:VEVENT', `UID:${hashText(`${date}|${summary}`)}-${icsDate(date)}@tandem-notes`, `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${icsDate(date)}`, `DTEND;VALUE=DATE:${icsDate(addDays(date, 1))}`,
      fold(`SUMMARY:${icsText(summary)}`), fold(`DESCRIPTION:${icsText(description)}`), 'TRANSP:TRANSPARENT', 'END:VEVENT');
  };
  for (const d of plan) {
    if (!d.items.length) continue;
    const study = d.items.filter((x) => x.kind !== 'todo');
    const hours = study.reduce((s, x) => s + x.hours, 0);
    const summary = d.items.some((x) => x.kind === 'final')
      ? 'Revision: full review'
      : `Revision (${hours} h): ${[...new Set(study.map((x) => x.title))].slice(0, 3).join(', ')}`;
    event(d.date, summary, d.items.map((x) => `${x.kind === 'todo' ? 'To-do' : x.kind === 'review' ? 'Review' : x.kind === 'final' ? 'Final' : 'Learn'}: ${x.title}${x.hours ? ` (${x.hours} h)` : ''}`).join('\n'));
  }
  event(examDate, `Exam: ${examTitle}`, 'Good luck! Plan made with Tandem Notes.');
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}
