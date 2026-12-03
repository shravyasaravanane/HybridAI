/**
 * Readiness: an explainable exam-readiness score per course. Every part is
 * shown with its own value and weight, so the student can see the maths:
 *
 *   readiness = 30% × syllabus coverage
 *             + 40% × quiz mastery (share of quiz answers right, across topics)
 *             + 20% × flashcard retention (average Leitner box progress)
 *             + 10% × consistency (days studied in the last 14)
 *
 * Parts with no data yet count as 0 and say so. Pure and unit-tested.
 */
import { activeDays, type ActivityLog } from './activity';
import type { Coverage } from './courses';
import type { Card } from './srs';
import type { TopicStat } from './weak';

export interface ReadinessPart {
  id: 'coverage' | 'mastery' | 'retention' | 'consistency';
  label: string;
  weight: number;
  /** 0 to 1, or null when there is no data yet. */
  value: number | null;
  detail: string;
}

export interface Readiness {
  score: number;
  parts: ReadinessPart[];
  /** "30% × 0.80 + 40% × 0.55 + …" */
  formula: string;
}

export interface TopicMastery {
  topic: string;
  noteTitle: string;
  correct: number;
  total: number;
  mastery: number;
}

export function topicMastery(stats: TopicStat[]): TopicMastery[] {
  return stats
    .filter((t) => t.total > 0)
    .map((t) => ({ topic: t.topic, noteTitle: t.noteTitle, correct: t.correct, total: t.total, mastery: t.correct / t.total }))
    .sort((a, b) => a.mastery - b.mastery);
}

export function readiness(input: { coverage: Coverage; stats: TopicStat[]; cards: Card[]; activity: ActivityLog; today: string; noteIds: string[] }): Readiness {
  const { coverage, stats, cards, activity, today, noteIds } = input;
  const answered = stats.reduce((s, t) => s + t.total, 0);
  const right = stats.reduce((s, t) => s + t.correct, 0);
  const days = activeDays(activity, today, 14, noteIds);
  const parts: ReadinessPart[] = [
    {
      id: 'coverage', label: 'Syllabus coverage', weight: 0.3,
      value: coverage.total ? coverage.covered / coverage.total : null,
      detail: coverage.total ? `${coverage.covered} of ${coverage.total} syllabus topics are in your notes or ticked` : 'No syllabus yet: paste one to measure coverage',
    },
    {
      id: 'mastery', label: 'Quiz mastery', weight: 0.4,
      value: answered ? right / answered : null,
      detail: answered ? `${Math.round(right * 100) / 100} of ${answered} quiz answers right, across ${stats.length} topic${stats.length === 1 ? '' : 's'}` : 'No quiz answers yet: take a quiz or mock exam',
    },
    {
      id: 'retention', label: 'Flashcard retention', weight: 0.2,
      value: cards.length ? cards.reduce((s, c) => s + (c.box - 1) / 4, 0) / cards.length : null,
      detail: cards.length ? `${cards.length} cards, average box ${(cards.reduce((s, c) => s + c.box, 0) / cards.length).toFixed(1)} of 5` : 'No flashcards yet',
    },
    {
      id: 'consistency', label: 'Consistency', weight: 0.1,
      value: days / 14,
      detail: `Studied on ${days} of the last 14 days`,
    },
  ];
  const score = Math.round(100 * parts.reduce((s, p) => s + p.weight * (p.value ?? 0), 0));
  const formula = `${parts.map((p) => `${Math.round(p.weight * 100)}% × ${(p.value ?? 0).toFixed(2)}`).join(' + ')} = ${score}%`;
  return { score, parts, formula };
}

export interface NextStep {
  action: 'cards' | 'weak' | 'syllabus' | 'quiz' | 'mock' | 'night' | 'sheet';
  label: string;
  why: string;
}

/** Up to 4 concrete next steps, most useful first. */
export function nextSteps(input: { dueCards: number; weak: TopicMastery[]; uncovered: string[]; answered: number; daysToExam: number | null; hasSheet: boolean }): NextStep[] {
  const s: NextStep[] = [];
  if (input.daysToExam !== null && input.daysToExam >= 0 && input.daysToExam <= 1) s.push({ action: 'night', label: 'Night-before mode', why: 'Your exam is tomorrow or today: likely questions, a crash sheet and a 15-minute quiz.' });
  if (input.dueCards > 0) s.push({ action: 'cards', label: `Review ${input.dueCards} due card${input.dueCards === 1 ? '' : 's'}`, why: 'Spaced repetition works best on the day cards are due.' });
  if (input.weak.length) s.push({ action: 'weak', label: `Practise ${input.weak.slice(0, 3).map((w) => w.topic).join(', ')}`, why: `Your weakest topic${input.weak.length > 1 ? 's' : ''} by quiz accuracy.` });
  if (input.uncovered.length) s.push({ action: 'syllabus', label: `Add notes on ${input.uncovered.slice(0, 2).join(' and ')}`, why: `${input.uncovered.length} syllabus topic${input.uncovered.length === 1 ? ' is' : 's are'} not in your notes yet.` });
  if (!input.hasSheet) s.push({ action: 'sheet', label: 'Make a study sheet', why: 'A checked summary is the fastest way to revise this note.' });
  if (input.answered < 10) s.push({ action: 'quiz', label: 'Take a quiz', why: 'Readiness needs quiz answers to measure mastery.' });
  else if (input.daysToExam !== null && input.daysToExam <= 14) s.push({ action: 'mock', label: 'Sit a timed mock exam', why: 'Practise under time pressure before the real thing.' });
  return s.slice(0, 4);
}
