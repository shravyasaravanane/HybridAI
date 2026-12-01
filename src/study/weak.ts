/**
 * Weak-spot tracker: per-topic quiz accuracy across sessions, stored in this
 * browser only (counts and topic names, never answers or note text).
 */
import type { QuizResults } from './quiz';
import { loadLocal, saveLocal } from './store';

export interface TopicStat {
  noteId: string;
  noteTitle: string;
  topic: string;
  correct: number;
  total: number;
  misses: number;
  lastAt: number;
}

const KEY = 'topics.v1';
const valid = (v: unknown) => Boolean(v && typeof v === 'object' && !Array.isArray(v));

export function loadTopics(): Record<string, TopicStat> {
  return loadLocal<Record<string, TopicStat>>(KEY, {}, valid);
}

/** Pure: merges one quiz's results into the topic stats. */
export function mergeTopics(stats: Record<string, TopicStat>, noteId: string, noteTitle: string, r: QuizResults, now = Date.now()): Record<string, TopicStat> {
  const out = { ...stats };
  for (const t of r.topics) {
    const key = `${noteId}|${t.topic.toLowerCase()}`;
    const prev = out[key] ?? { noteId, noteTitle, topic: t.topic, correct: 0, total: 0, misses: 0, lastAt: now };
    out[key] = {
      ...prev,
      noteTitle,
      correct: prev.correct + t.correct,
      total: prev.total + t.total,
      misses: prev.misses + (t.total - t.correct),
      lastAt: now,
    };
  }
  return out;
}

export function recordQuizTopics(noteId: string, noteTitle: string, r: QuizResults): void {
  saveLocal(KEY, mergeTopics(loadTopics(), noteId, noteTitle, r));
  const log = loadLocal<{ at: number; percent: number }[]>(`quizlog.${noteId}`, [], Array.isArray);
  saveLocal(`quizlog.${noteId}`, [...log, { at: Date.now(), percent: r.percent }].slice(-20));
}

/** Topics the student keeps missing: accuracy under 70% with at least 2 answers, worst first. */
export function weakSpots(stats: Record<string, TopicStat>, noteId?: string): TopicStat[] {
  return Object.values(stats)
    .filter((t) => (!noteId || t.noteId === noteId) && t.total >= 2 && t.correct / t.total < 0.7)
    .sort((a, b) => a.correct / a.total - b.correct / b.total || b.misses - a.misses);
}
