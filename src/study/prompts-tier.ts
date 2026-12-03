/**
 * Prompts for the Tier 1-3 study tools. Same rules as prompts.ts: short,
 * fixed JSON format (one schema on-device and in the cloud), only facts from
 * the notes, note-derived input in the shielded INPUT field. All run through
 * the existing router via StudyAI.call().
 */
import type { TaskArgs, TaskDef } from '../ai/tasks';
import { FAITHFUL_RULES, STRICT_RULE } from './prompts';

export type ToolTaskId = 'chat' | 'feynman' | 'likely';

const str = { type: 'string' } as const;
const strList = { type: 'array', items: str } as const;
const obj = (props: Record<string, unknown>, required: string[]) => ({ type: 'object', properties: props, required });
const strict = (a: TaskArgs) => (a.strict ? [STRICT_RULE] : []);
const input = (a: TaskArgs) => (a.question ? ['INPUT:', a.question] : []);

export const CHAT_SCHEMA = obj({ answer: str, cites: strList, found: { type: 'boolean' } }, ['answer', 'cites', 'found']);

const point = obj({ point: str, quote: str }, ['point', 'quote']);
export const FEYNMAN_SCHEMA = obj({
  correct: { type: 'array', items: point },
  missing: { type: 'array', items: point },
  wrong: { type: 'array', items: obj({ point: str, quote: str, why: str }, ['point', 'quote']) },
  follow_up: str,
}, ['correct', 'missing', 'wrong', 'follow_up']);

export const LIKELY_SCHEMA = obj({ questions: { type: 'array', items: obj({ question: str, why: str, source: str }, ['question', 'source']) } }, ['questions']);

export const TOOL_TASKS: Record<ToolTaskId, TaskDef> = {
  chat: {
    id: 'chat',
    label: 'Chat with my notes',
    hint: 'Answers with citations',
    structured: true,
    schema: CHAT_SCHEMA,
    instructions: (a) => [
      'The NOTE is a list of numbered sentences [S1], [S2]… from the student\'s notes, each with its note name. Answer the QUESTION in INPUT using ONLY these sentences.',
      '"answer": 1-4 plain sentences. "cites": the ids (like "S2") of every sentence you used. "found": false if the sentences do not answer the question; then "answer" is "" and "cites" is [].',
      'Never use outside knowledge. Do not write the ids inside the answer.',
      ...FAITHFUL_RULES,
      ...strict(a),
      ...input(a),
    ],
  },
  feynman: {
    id: 'feynman',
    label: 'Feynman check',
    hint: 'Check your explanation',
    structured: true,
    schema: FEYNMAN_SCHEMA,
    instructions: (a) => [
      'A student explained a concept in their own words (INPUT). Compare it with the NOTE.',
      '"correct": points the student got right. "missing": important points from the note they left out. "wrong": things they said that the note contradicts, with "why".',
      'Every item needs "quote": one sentence copied word for word from the NOTE. Keep each "point" short. Talk to the student as "you".',
      '"follow_up": one question that makes them think about what they missed.',
      ...FAITHFUL_RULES,
      ...strict(a),
      ...input(a),
    ],
  },
  likely: {
    id: 'likely',
    label: 'Likely exam questions',
    hint: 'What will probably be asked',
    structured: true,
    schema: LIKELY_SCHEMA,
    instructions: (a) => [
      `List the ${a.count ?? 6} exam questions most likely to be asked about the NOTE: what it stresses, says is examinable, repeats, or gives worked examples for.`,
      'Each: "question" (as an exam would ask it), "why" (one short reason, e.g. "the prof said it is on the midterm"), "source" (one sentence copied word for word from the NOTE).',
      ...FAITHFUL_RULES,
      ...strict(a),
    ],
  },
};
