import { describe, expect, it } from 'vitest';
import { InferenceMode } from 'firebase/ai';
import { asQuizResults, fromProblem, fromQuiz, markChoice, marksFrom, mockResults, totalMinutes } from '../src/study/mock';
import { courseNote, newCourse } from '../src/study/courses';
import type { QuizQ } from '../src/study/quiz';
import { HybridEngine } from '../src/ai/engine';
import { route } from '../src/ai/router';
import type { AppConfig } from '../src/firebase';
import { StudyAI } from '../src/study/runner';
import { QUIZ_SCHEMA } from '../src/study/prompts';
import { buildPrompt } from '../src/ai/tasks';
import { CS_SCHEDULING } from '../src/study/fixtures';
import { fakeStudent, type Call } from './helpers/fakeStudent';

const q = (id: string, topic: string): QuizQ => ({ id, type: 'mcq', question: `Q${id}?`, options: ['a', 'b', 'c', 'd'], answer: 1, modelAnswer: 'b', source: 'src', topic, skill: 'recall' });

describe('mock exam marking', () => {
  const A = [fromQuiz(q('1', 'RR'), 'A'), fromQuiz(q('2', 'SJF'), 'A')];
  const B = fromQuiz({ ...q('3', 'RR'), type: 'short', options: [], answer: -1, modelAnswer: 'Short jobs wait.' }, 'B');
  const C = fromProblem({ problem: 'Average waiting time?', steps: ['0 + 24 + 27 = 51', '51 / 3 = 17'], answer: '17', basedOn: 'src', mathIssues: [] }, 0);
  const qs = [...A, B, C];

  it('marks sections with partial credit and times the paper', () => {
    expect(markChoice(A[0], 1).awarded).toBe(1);
    expect(markChoice(A[1], 3).awarded).toBe(0);
    expect(markChoice(A[1], undefined).awarded).toBe(0);
    expect(marksFrom(B, 0.6)).toBe(2); // 1.8 → 2 (half marks)
    expect(marksFrom(C, 0.35)).toBe(2); // 1.75 → 2
    expect(marksFrom(C, NaN)).toBe(0);
    expect(totalMinutes(qs)).toBe(Math.ceil(1.5 * 2 + 4 + 8));
  });

  it('gives section and topic breakdowns and the mistakes to retry', () => {
    const answers = [markChoice(A[0], 1), markChoice(A[1], 0), { qid: B.id, awarded: 1.5 }, { qid: C.id, awarded: 5 }];
    const r = mockResults(qs, answers, 60_000);
    expect(r).toMatchObject({ awarded: 7.5, total: 10, percent: 75 });
    expect(r.sections).toEqual([{ section: 'A', awarded: 1, total: 2 }, { section: 'B', awarded: 1.5, total: 3 }, { section: 'C', awarded: 5, total: 5 }]);
    expect(r.topics[0]).toEqual({ topic: 'SJF', awarded: 0, total: 1 });
    expect(r.mistakes.map((m) => m.q.id)).toEqual([A[1].id, B.id]);
    expect(asQuizResults(r).topics.find((t) => t.topic === 'RR')).toEqual({ topic: 'RR', correct: 2.5, total: 4 });
  });

  it('a course exam made of any device-only note is device-only as a whole', () => {
    const c = { ...newCourse('OS', 'c'), noteIds: ['a', 'b'] };
    const n = courseNote(c, [{ id: 'a', title: 'A', body: 'x', private: false }, { id: 'b', title: 'B', body: 'y', private: true }, { id: 'z', title: 'Z', body: 'z', private: false }]);
    expect(n).toMatchObject({ id: 'course:c', title: 'OS', private: true });
    expect(n.body).toBe('## A\n\nx\n\n## B\n\ny');
  });
});

describe('sections ask for one question type', () => {
  it('prompts for only MCQ or only short answers, and keeps only that type', async () => {
    expect(buildPrompt('quiz', { title: 'T', body: 'x', kind: 'mcq', count: 3 })).toMatch(/ALL of type "mcq"/);
    expect(buildPrompt('quiz', { title: 'T', body: 'x', kind: 'short', count: 2 })).toMatch(/ALL of type "short"/);
    const config: AppConfig = { cloudModel: 'c', onDeviceMaxChars: 6000, privacyShieldEnabled: true, shieldMaxChunks: 4, defaultRouting: 'auto', announcement: '', cloudEnabled: true, promptTemplates: {} };
    const calls: Call[] = [];
    const src = 'Aging fixes starvation by slowly raising the priority of waiting processes.';
    const engine = new HybridEngine(null, () => config, fakeStudent({ nano: true, calls, handler: (schema) => (schema === QUIZ_SCHEMA ? { questions: [
      { type: 'tf', question: 'Aging fixes starvation.', options: ['True', 'False'], answer: 0, source: src, topic: 'P' },
      { type: 'mcq', question: 'What fixes starvation?', options: ['Aging', 'FCFS', 'Paging', 'SJF'], answer: 0, model_answer: 'Aging', source: src, topic: 'P' },
    ] } : { entities: [] }) }));
    const ai = new StudyAI({
      run: (o) => engine.run(o),
      decide: (chars, privateNote) => route({ routing: 'cloud', online: true, device: 'available', chars, maxOnDeviceChars: 6000, privateNote, privacyShieldEnabled: true, cloudEnabled: true }),
      context: (chars) => ({ deviceReady: true, online: true, cloudEnabled: true, fitsOnDevice: chars <= 6000, privacyShieldEnabled: true }),
      budget: () => 6000,
    });
    const r = await ai.quiz({ id: 'n', title: CS_SCHEDULING.title, body: CS_SCHEDULING.body, private: true }, { count: 1, difficulty: 'medium', only: 'mcq' });
    expect(r.data.map((x) => x.type)).toEqual(['mcq']);
    expect(calls.every((c) => c.mode === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
  });
});
