import { describe, expect, it } from 'vitest';
import { InferenceMode } from 'firebase/ai';
import { indexSource } from '../src/study/faithful';
import {
  advance, answer, gradeChoice, gradeShort, mistakesQuiz, newSession, normalizeExplain, normalizeMark, normalizeQuiz, reshuffle, results,
} from '../src/study/quiz';
import { mergeTopics, weakSpots } from '../src/study/weak';
import { CS_SCHEDULING, HINDI_NOTE } from '../src/study/fixtures';
import { HybridEngine } from '../src/ai/engine';
import { route } from '../src/ai/router';
import type { AppConfig } from '../src/firebase';
import { StudyAI } from '../src/study/runner';
import { EXPLAIN_SCHEMA, MARK_SCHEMA, QUIZ_SCHEMA, REWORD_SCHEMA } from '../src/study/prompts';
import { fakeStudent, type Call } from './helpers/fakeStudent';

const cs = indexSource(`${CS_SCHEDULING.title}\n${CS_SCHEDULING.body}`);

const MCQ = {
  type: 'mcq', question: 'What fixes starvation in priority scheduling?', options: ['Aging', 'FCFS', 'A larger quantum', 'Paging'], answer: 0,
  model_answer: 'Aging', source: 'Aging fixes starvation by slowly raising the priority of waiting processes.', topic: 'Priority', skill: 'recall',
};
const TF = { type: 'tf', question: 'If q is too large, Round Robin behaves like FCFS.', options: ['True', 'False'], answer: 0, source: 'If q is too large, RR behaves like FCFS.', topic: 'Round Robin' };
const SHORT = { type: 'short', question: 'What is the convoy effect?', model_answer: 'Short jobs wait behind long ones.', source: 'It is simple but suffers from the convoy effect: short jobs wait behind long ones.', topic: 'FCFS', skill: 'recall' };

describe('quiz validation', () => {
  it('keeps grounded mcq, true/false and short-answer questions', () => {
    const { questions, rejected } = normalizeQuiz({ questions: [MCQ, TF, SHORT] }, cs);
    expect(rejected).toEqual([]);
    expect(questions.map((q) => q.type)).toEqual(['mcq', 'tf', 'short']);
    expect(questions[0].modelAnswer).toBe('Aging');
    expect(questions[1].options).toEqual(['True', 'False']);
    expect(questions.every((q) => cs.text.includes(q.source.toLowerCase().slice(0, 30)))).toBe(true);
  });

  it('rejects questions whose source quote is not in the note', () => {
    const { questions, rejected } = normalizeQuiz({ questions: [{ ...MCQ, source: 'Aging was introduced by IBM in 1968.' }] }, cs);
    expect(questions).toEqual([]);
    expect(rejected[0].reason).toMatch(/source quote/);
  });

  it('rejects answers the note does not support, and malformed questions', () => {
    const { rejected } = normalizeQuiz({ questions: [
      { ...MCQ, question: 'What does Linux use?', options: ['CFS', 'FCFS', 'SJF', 'RR'], model_answer: 'CFS', answer: 0 },
      { ...MCQ, options: ['Aging', 'FCFS', 'Paging'] },
      { ...MCQ, options: ['Aging', 'aging', 'FCFS', 'SJF'] },
      { ...MCQ, answer: 7 },
      { ...SHORT, model_answer: '' },
      { ...MCQ }, { ...MCQ },
    ] }, cs);
    expect(rejected.map((r) => r.reason)).toEqual([
      expect.stringMatching(/not supported/), expect.stringMatching(/exactly 4/), expect.stringMatching(/repeat/),
      expect.stringMatching(/correct option/), expect.stringMatching(/model answer/), expect.stringMatching(/duplicate/),
    ]);
  });

  it('normalises true/false labels in other languages', () => {
    const hi = indexSource(HINDI_NOTE.body);
    const { questions } = normalizeQuiz({ questions: [{ type: 'tf', question: 'चुनाव हर 5 साल में होते हैं।', options: ['सही', 'गलत'], answer: 0, source: 'चुनाव हर 5 साल में होते हैं।', topic: 'चुनाव' }] }, hi);
    expect(questions[0]).toMatchObject({ type: 'tf', options: ['True', 'False'], answer: 0 });
  });
});

describe('quiz scoring and sessions', () => {
  const qs = normalizeQuiz({ questions: [MCQ, TF, SHORT] }, cs).questions;

  it('grades choices and short answers with partial credit', () => {
    expect(gradeChoice(qs[0], 0)).toMatchObject({ correct: true, score: 1 });
    expect(gradeChoice(qs[0], 2)).toMatchObject({ correct: false, score: 0 });
    expect(gradeShort(qs[2], 'long jobs', { score: 0.6 })).toMatchObject({ score: 0.5, correct: false });
    expect(gradeShort(qs[2], 'short wait', { score: 0.8 })).toMatchObject({ score: 0.75, correct: true });
    expect(normalizeMark({ score: 80, feedback: 'ok' })?.score).toBe(0.8);
    expect(normalizeMark({ feedback: 'no score' })).toBeNull();
    expect(normalizeExplain({ why_correct: 'Because.', why_wrong: 'Not that.' })).toEqual({ correct: 'Because.', wrong: 'Not that.', example: '' });
  });

  it('re-asks a missed question later in the session, once, and results count first attempts only', () => {
    let s = newSession(qs, 0);
    s = answer(s, gradeChoice(qs[0], 1)); // wrong
    expect(s.questions).toHaveLength(4);
    expect(s.questions[3].retryOf).toBe(qs[0].id);
    s = advance(s);
    s = answer(s, gradeChoice(s.questions[1], 0)); // right
    s = advance(s);
    s = answer(s, gradeShort(s.questions[2], 'x', { score: 1 }));
    s = advance(s);
    s = answer(s, gradeChoice(s.questions[3], 3)); // wrong again: not re-queued twice
    expect(s.questions).toHaveLength(4);
    s = advance(s, 90_000);
    expect(s.finishedAt).toBe(90_000);
    const r = results(s);
    expect(r).toMatchObject({ score: 2, total: 3, percent: 67, timeMs: 90_000 });
    expect(r.missed.map((m) => m.q.id)).toEqual([qs[0].id]);
    expect(r.topics[0]).toMatchObject({ topic: 'Priority', correct: 0, total: 1 });
    const retry = mistakesQuiz(r, () => 0);
    expect(retry).toHaveLength(1);
    expect(retry[0].options[retry[0].answer]).toBe('Aging');
  });

  it('reshuffles options but keeps the correct answer', () => {
    const q = reshuffle(qs[0], () => 0.99);
    expect(q.options[q.answer]).toBe('Aging');
    expect(q.options).not.toEqual(qs[0].options);
  });

  it('tracks weak spots per topic (counts only)', () => {
    const s0 = newSession(qs, 0);
    let s = answer(s0, gradeChoice(qs[0], 1));
    s = advance(answer(advance(s), gradeChoice(s.questions[1], 1)));
    const r = results(s);
    let stats = mergeTopics({}, 'n1', 'OS', r, 1);
    stats = mergeTopics(stats, 'n1', 'OS', r, 2);
    const weak = weakSpots(stats);
    expect(weak.map((w) => w.topic)).toEqual(['Priority', 'Round Robin']);
    expect(JSON.stringify(stats)).not.toContain('starvation');
  });
});

describe('quiz through the real engine and router', () => {
  const config: AppConfig = { cloudModel: 'c', onDeviceMaxChars: 6000, privacyShieldEnabled: true, shieldMaxChunks: 4, defaultRouting: 'auto', announcement: '', cloudEnabled: true, promptTemplates: {} };
  const handler = (schema: unknown, _n: string, prompt: string) => {
    if (schema === QUIZ_SCHEMA) return { questions: [MCQ, TF, SHORT, { ...MCQ, question: 'Who invented RR?', options: ['Kleinrock', 'Aging', 'FCFS', 'SJF'], model_answer: 'Kleinrock', source: 'Kleinrock invented RR.' }] };
    if (schema === EXPLAIN_SCHEMA) return { why_correct: 'Aging fixes starvation by slowly raising the priority of waiting processes.', why_wrong: 'FCFS is about arrival order, not starvation.' };
    if (schema === MARK_SCHEMA) return { score: 0.5, covered: ['waiting'], missed: ['long jobs'], feedback: 'You covered waiting but missed long jobs.' };
    if (schema === REWORD_SCHEMA) return { question: 'Which technique stops low-priority processes from starving?', options: ['FCFS', 'Paging', 'Aging', 'A larger quantum'], answer: 2 };
    return { entities: [], prompt };
  };
  const make = (calls: Call[]) => {
    const engine = new HybridEngine(null, () => config, fakeStudent({ nano: true, handler, calls }));
    return new StudyAI({
      run: (o) => engine.run(o),
      decide: (chars, privateNote) => route({ routing: 'cloud', online: true, device: 'available', chars, maxOnDeviceChars: 6000, privateNote, privacyShieldEnabled: true, cloudEnabled: true }),
      context: (chars) => ({ deviceReady: true, online: true, cloudEnabled: true, fitsOnDevice: chars <= 6000, privacyShieldEnabled: true }),
      budget: () => 6000,
    });
  };
  const note = { id: 'cs', title: CS_SCHEDULING.title, body: CS_SCHEDULING.body, private: true };

  it('device-only note in Cloud mode: quiz, explanation, marking and reword all stay on-device', async () => {
    const calls: Call[] = [];
    const ai = make(calls);
    const run = await ai.quiz(note, { count: 3, difficulty: 'medium' });
    expect(run.data).toHaveLength(3);
    expect(run.rejected.some((r) => /source quote/.test(r.reason))).toBe(true);
    const q = run.data[0];
    const ex = await ai.explain(note, q, 'FCFS', 'why');
    expect(ex.data.correct).toMatch(/Aging/);
    expect(ex.data.wrong).toMatch(/FCFS/);
    expect(ex.data.unsupported).toEqual([]);
    const mark = await ai.mark(note, run.data[2], 'They wait');
    expect(mark.data.score).toBe(0.5);
    const re = await ai.reword(note, q);
    expect(re?.options[re.answer]).toBe('Aging');
    expect(calls.every((c) => c.mode === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
  });

  it('the student\'s chosen answer travels in the shielded input field', async () => {
    const calls: Call[] = [];
    const ai = make(calls);
    const shared = { ...note, private: false };
    const q = (await ai.quiz(shared, { count: 1, difficulty: 'easy' })).data[0];
    await ai.explain(shared, q, 'Email me at alex.k@uni.example', 'why');
    const cloud = calls.filter((c) => c.mode === InferenceMode.ONLY_IN_CLOUD && c.schema === EXPLAIN_SCHEMA);
    expect(cloud.length).toBe(1);
    expect(cloud[0].prompt).not.toContain('alex.k@uni.example');
    expect(cloud[0].prompt).toContain('INPUT:');
  });

  it('"Study these" builds a quiz focused on the weak topics', async () => {
    const calls: Call[] = [];
    const ai = make(calls);
    await ai.quiz(note, { count: 2, difficulty: 'medium', focus: ['Round Robin', 'Priority'] });
    const quizCalls = calls.filter((c) => c.schema === QUIZ_SCHEMA);
    expect(quizCalls[0].prompt).toContain('FOCUS TOPICS: Round Robin, Priority');
  });
});
