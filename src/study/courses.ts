/**
 * Courses: group notes, turn a pasted syllabus into a topic checklist, and
 * measure coverage (which syllabus topics your notes actually mention).
 * Stored in this browser only. Pure helpers are unit-tested.
 */
import { contentWords, norm, stem } from './text';
import { loadLocal, saveLocal } from './store';

export interface CourseTopic {
  id: string;
  text: string;
  /** Ticked by the student by hand. */
  done: boolean;
}

export interface Course {
  id: string;
  name: string;
  noteIds: string[];
  topics: CourseTopic[];
  examDate?: string;
  created: number;
}

const KEY = 'courses.v1';
export const loadCourses = (): Course[] => loadLocal<Course[]>(KEY, [], Array.isArray);
export const saveCourses = (c: Course[]) => saveLocal(KEY, c);

const PREFIX = /^\s*(?:[-*•▪◦]|\d+[.)]|\(?[a-z]\)|week\s*\d+\s*[:.-]?|lecture\s*\d+\s*[:.-]?|unit\s*\d+\s*[:.-]?|topic\s*\d*\s*[:.-]?|module\s*\d+\s*[:.-]?|ch(?:apter)?\.?\s*\d+\s*[:.-]?)\s*/i;
const SKIP = /^(syllabus|course outline|assessment|grading|schedule|reading list|readings?|office hours|contact|policies|learning outcomes|topics?)\s*:?$/i;

/** Pasted syllabus → clean, de-duplicated topic list. "Week 3: A, B; C" gives A, B, C. */
export function parseSyllabus(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || SKIP.test(line)) continue;
    // Strip several stacked prefixes ("1. Week 2: …").
    for (let i = 0; i < 3; i++) line = line.replace(PREFIX, '');
    line = line.replace(/\s*\(\s*(?:\d+\s*(?:hrs?|hours?|marks?|%)|due[^)]*)\)\s*$/i, '').trim();
    const parts = line.length > 60 || /[;,]/.test(line) ? line.split(/\s*[;,]\s*/) : [line];
    for (const p of parts) {
      const t = p.replace(/[.:]+$/, '').trim();
      if (t.length < 3 || t.length > 90 || SKIP.test(t)) continue;
      const k = norm(t);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}

export interface CoverNote {
  id: string;
  title: string;
  body: string;
}

/** Notes that mention a topic: all its content words (stemmed) appear in the note. */
export function notesCovering(topic: string, notes: CoverNote[]): string[] {
  const words = [...new Set(contentWords(topic).map(stem))];
  if (!words.length) return [];
  return notes.filter((n) => {
    const have = new Set(contentWords(`${n.title}\n${n.body}`).map(stem));
    const hits = words.filter((w) => have.has(w)).length;
    // Long topic names: allow one missing word.
    return words.length >= 4 ? hits >= words.length - 1 : hits === words.length;
  }).map((n) => n.id);
}

export interface Coverage {
  total: number;
  covered: number;
  percent: number;
  topics: { topic: CourseTopic; noteIds: string[]; covered: boolean }[];
}

/** A topic counts as covered when a course note mentions it or the student ticked it. */
export function courseCoverage(course: Course, notes: CoverNote[]): Coverage {
  const mine = notes.filter((n) => course.noteIds.includes(n.id));
  const topics = course.topics.map((t) => {
    const noteIds = notesCovering(t.text, mine);
    return { topic: t, noteIds, covered: t.done || noteIds.length > 0 };
  });
  const covered = topics.filter((t) => t.covered).length;
  return { total: topics.length, covered, percent: topics.length ? Math.round((covered / topics.length) * 100) : 0, topics };
}

export function newCourse(name: string, id = `c${Date.now().toString(36)}`): Course {
  return { id, name: name.trim() || 'New course', noteIds: [], topics: [], created: Date.now() };
}

export function topicsFromText(text: string, existing: CourseTopic[] = []): CourseTopic[] {
  const have = new Set(existing.map((t) => norm(t.text)));
  const fresh = parseSyllabus(text).filter((t) => !have.has(norm(t))).map((t, i) => ({ id: `t${Date.now().toString(36)}${i}`, text: t, done: false }));
  return [...existing, ...fresh];
}

/** The course a note belongs to (first match). */
export function courseOf(noteId: string, courses: Course[]): Course | undefined {
  return courses.find((c) => c.noteIds.includes(noteId));
}

/**
 * One study note made of all of a course's notes (headed by note title), for
 * course-wide tools (mock exam, night-before). If ANY note in the course is
 * device-only, the combined note is device-only too, so the router keeps
 * every call on this device.
 */
export function courseNote(course: Course, notes: { id: string; title: string; body: string; private: boolean }[]): { id: string; title: string; body: string; private: boolean } {
  const mine = notes.filter((n) => course.noteIds.includes(n.id) && n.body.trim());
  return {
    id: `course:${course.id}`,
    title: course.name,
    body: mine.map((n) => `## ${n.title || 'Untitled'}\n\n${n.body.trim()}`).join('\n\n'),
    private: mine.some((n) => n.private),
  };
}
