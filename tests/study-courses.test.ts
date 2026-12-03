import { describe, expect, it } from 'vitest';
import { courseCoverage, newCourse, notesCovering, parseSyllabus, topicsFromText } from '../src/study/courses';
import { activeDays, addActivity, heatmap } from '../src/study/activity';
import { nextSteps, readiness, topicMastery } from '../src/study/readiness';
import { newCard } from '../src/study/srs';
import { BIO_CELL_CYCLE, CS_SCHEDULING } from '../src/study/fixtures';

const SYLLABUS = `COMP 301 Operating Systems — Syllabus
Week 1: Processes and threads
Week 2: CPU scheduling; Round Robin, priority scheduling
3. Deadlocks (4 hrs)
- Virtual memory
Assessment:
Week 2: CPU scheduling`;

describe('courses', () => {
  it('turns a pasted syllabus into a clean topic list', () => {
    expect(parseSyllabus(SYLLABUS)).toEqual(['COMP 301 Operating Systems — Syllabus', 'Processes and threads', 'CPU scheduling', 'Round Robin', 'priority scheduling', 'Deadlocks', 'Virtual memory']);
  });

  it('measures coverage from the course notes and manual ticks', () => {
    const notes = [{ id: 'cs', title: CS_SCHEDULING.title, body: CS_SCHEDULING.body }, { id: 'bio', title: BIO_CELL_CYCLE.title, body: BIO_CELL_CYCLE.body }];
    expect(notesCovering('Round Robin', notes)).toEqual(['cs']);
    expect(notesCovering('Mitosis stages', notes)).toEqual(['bio']);
    const c = { ...newCourse('OS', 'c1'), noteIds: ['cs'], topics: topicsFromText('CPU scheduling\nRound Robin\nDeadlocks\nVirtual memory\nMitosis') };
    c.topics[3].done = true;
    const cov = courseCoverage(c, notes);
    expect(cov).toMatchObject({ total: 5, covered: 3, percent: 60 });
    expect(cov.topics.find((t) => t.topic.text === 'Mitosis')?.covered).toBe(false); // the bio note is not in this course
    expect(topicsFromText('Round Robin\nNew topic', c.topics).map((t) => t.text)).toHaveLength(6);
  });
});

describe('activity heatmap', () => {
  it('counts per day, aligns weeks to Monday and scales levels', () => {
    let log = { days: {} };
    log = addActivity(log, 'quiz', new Date(2026, 11, 3), 'cs', 5);
    log = addActivity(log, 'cards', new Date(2026, 11, 2), 'bio');
    const cols = heatmap(log, '2026-12-03', 2);
    expect(cols).toHaveLength(2);
    expect(cols[0][0].date).toBe('2026-11-23'); // Monday
    const flat = cols.flat();
    expect(flat.find((c) => c.date === '2026-12-03')).toMatchObject({ count: 5, level: 4 });
    expect(flat.find((c) => c.date === '2026-12-02')).toMatchObject({ count: 1, level: 1 });
    expect(heatmap(log, '2026-12-03', 2, ['bio']).flat().find((c) => c.date === '2026-12-03')?.count).toBe(0);
    expect(activeDays(log, '2026-12-03', 14)).toBe(2);
    expect(activeDays(log, '2026-12-03', 14, ['cs'])).toBe(1);
  });
});

describe('readiness', () => {
  it('is an explainable weighted score', () => {
    const coverage = { total: 4, covered: 3, percent: 75, topics: [] };
    const stats = [{ noteId: 'cs', noteTitle: 'OS', topic: 'RR', correct: 3, total: 4, misses: 1, lastAt: 0 }, { noteId: 'cs', noteTitle: 'OS', topic: 'SJF', correct: 1, total: 4, misses: 3, lastAt: 0 }];
    const cards = [{ ...newCard('cs', 'OS', 'a', 'b', '2026-12-01'), box: 5 }, newCard('cs', 'OS', 'c', 'd', '2026-12-01')];
    let activity = { days: {} };
    for (let i = 0; i < 7; i++) activity = addActivity(activity, 'quiz', new Date(2026, 11, 3 - i), 'cs');
    const r = readiness({ coverage, stats, cards, activity, today: '2026-12-03', noteIds: ['cs'] });
    // 0.3*0.75 + 0.4*0.5 + 0.2*0.5 + 0.1*0.5 = 0.575
    expect(r.score).toBe(58);
    expect(r.formula).toBe('30% × 0.75 + 40% × 0.50 + 20% × 0.50 + 10% × 0.50 = 58%');
    expect(r.parts.map((p) => p.id)).toEqual(['coverage', 'mastery', 'retention', 'consistency']);
    const empty = readiness({ coverage: { total: 0, covered: 0, percent: 0, topics: [] }, stats: [], cards: [], activity: { days: {} }, today: '2026-12-03', noteIds: [] });
    expect(empty.score).toBe(0);
    expect(empty.parts[0].value).toBeNull();
    expect(topicMastery(stats).map((t) => t.topic)).toEqual(['SJF', 'RR']);
  });

  it('suggests concrete next steps', () => {
    const s = nextSteps({ dueCards: 3, weak: [{ topic: 'SJF', noteTitle: 'OS', correct: 1, total: 4, mastery: 0.25 }], uncovered: ['Deadlocks'], answered: 8, daysToExam: 1, hasSheet: true });
    expect(s.map((x) => x.action)).toEqual(['night', 'cards', 'weak', 'syllabus']);
    expect(nextSteps({ dueCards: 0, weak: [], uncovered: [], answered: 0, daysToExam: null, hasSheet: false }).map((x) => x.action)).toEqual(['sheet', 'quiz']);
  });
});
