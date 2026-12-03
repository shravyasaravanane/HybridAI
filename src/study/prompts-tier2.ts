/**
 * Prompts for the Tier 2-3 tools (code tracer, hint ladder, viva, notes
 * cleanup, mnemonics, image to notes, essay coach). Same contract as the
 * other student tasks: one JSON schema on-device and in the cloud, only
 * facts from the notes, note-derived input in the shielded INPUT field.
 */
import type { TaskArgs, TaskDef } from '../ai/tasks';
import { FAITHFUL_RULES, STRICT_RULE } from './prompts';

export type Tier2TaskId = 'trace' | 'solve' | 'viva' | 'cleanup' | 'mnemonic' | 'imagenotes' | 'essay';

const str = { type: 'string' } as const;
const int = { type: 'integer' } as const;
const strList = { type: 'array', items: str } as const;
const obj = (props: Record<string, unknown>, required: string[]) => ({ type: 'object', properties: props, required });
const strict = (a: TaskArgs) => (a.strict ? [STRICT_RULE] : []);
const input = (a: TaskArgs) => (a.question ? ['INPUT:', a.question] : []);

export const TRACE_SCHEMA = obj({
  language: str,
  lines: { type: 'array', items: obj({ line: int, explain: str }, ['line', 'explain']) },
  steps: { type: 'array', items: obj({ line: int, vars: { type: 'array', items: obj({ name: str, value: str }, ['name', 'value']) } }, ['line', 'vars']) },
  output: str,
}, ['language', 'lines', 'steps', 'output']);

export const SOLVE_SCHEMA = obj({ hints: strList, partial: strList, steps: strList, answer: str, method_quote: str }, ['hints', 'partial', 'steps', 'answer']);

export const VIVA_SCHEMA = obj({ feedback: str, score: { type: 'number' }, next_question: str, source: str }, ['next_question', 'source']);

export const CLEANUP_SCHEMA = obj({
  text: str,
  expansions: { type: 'array', items: obj({ short: str, long: str }, ['short', 'long']) },
  cues: strList, notes: strList, summary: str,
}, ['text']);

export const MNEMONIC_SCHEMA = obj({
  mnemonics: { type: 'array', items: obj({ terms: strList, kind: str, mnemonic: str }, ['terms', 'kind', 'mnemonic']) },
  analogies: { type: 'array', items: obj({ term: str, analogy: str }, ['term', 'analogy']) },
}, ['mnemonics', 'analogies']);

export const IMAGE_NOTES_SCHEMA = obj({ title: str, text: str, unclear: strList }, ['title', 'text']);

export const ESSAY_SCHEMA = obj({
  strengths: strList,
  improvements: { type: 'array', items: obj({ issue: str, quote: str, suggestion: str }, ['issue', 'suggestion']) },
  rubric: { type: 'array', items: obj({ criterion: str, met: str, comment: str }, ['criterion', 'met', 'comment']) },
  outline: strList,
  questions: strList,
}, ['strengths', 'improvements']);

/** Coaching only: the essay coach never writes the assignment. */
export const INTEGRITY_RULE = 'You are a writing COACH. Never write, rewrite or complete the essay or any paragraph of it. Give feedback, questions and an outline of the student\'s OWN points only.';

export const TIER2_TASKS: Record<Tier2TaskId, TaskDef> = {
  trace: {
    id: 'trace', label: 'Trace code', hint: 'Line by line', structured: true, schema: TRACE_SCHEMA,
    instructions: (a) => [
      'The NOTE is a short program. Trace it as the computer would run it.',
      '"language": the language name. "lines": for each important line number (1-based), a short plain explanation. "steps": in execution order, the line number and the value of every variable right after it runs. "output": exactly what the program prints (empty string if nothing).',
      'Do not guess at input from the user; if the program needs input, say so in "output".',
      'Plain text only.',
      ...strict(a),
    ],
  },
  solve: {
    id: 'solve', label: 'Worked solution', hint: 'Hint ladder', structured: true, schema: SOLVE_SCHEMA,
    instructions: (a) => [
      'Solve the PROBLEM in INPUT using only the methods and formulas in the NOTE.',
      '"hints": 3 hints from gentle to strong, without the answer. "partial": the first 1-2 steps of the working. "steps": the full working, one step per item, arithmetic shown. "answer": the final result. "method_quote": one sentence copied word for word from the NOTE whose method you used ("" if the note has none).',
      'Write maths as readable plain text (x^2, sqrt(x), a/b, *), never LaTeX. Check every calculation twice.',
      ...strict(a),
      ...input(a),
    ],
  },
  viva: {
    id: 'viva', label: 'Viva', hint: 'Oral exam practice', structured: true, schema: VIVA_SCHEMA,
    instructions: (a) => [
      'You are an examiner running an oral exam (viva) on the NOTE, one question at a time. INPUT has the round number, the last question and the student\'s answer (empty on round 1).',
      'If there is an answer: "feedback" = 1-2 sentences on what was right or missing (talk to the student as "you"), "score" from 0 to 1. On round 1 leave "feedback" empty and "score" 0.',
      '"next_question": one new question, a little harder than the last, answerable from the NOTE. "source": one sentence copied word for word from the NOTE that answers it.',
      ...FAITHFUL_RULES,
      ...strict(a),
      ...input(a),
    ],
  },
  cleanup: {
    id: 'cleanup', label: 'Clean up notes', hint: 'Headings, bullets, Cornell', structured: true, schema: CLEANUP_SCHEMA,
    instructions: (a) => [
      a.kind === 'cornell'
        ? 'Rewrite the NOTE in Cornell format. "cues": short cue questions or keywords. "notes": the main notes as short lines. "summary": 2-3 sentences. "text": the whole thing as plain text with the headings "Cues", "Notes" and "Summary".'
        : 'Tidy the messy NOTE: add clear headings, turn fragments into short bullet points ("- "), fix spelling, and expand abbreviations. "text": the tidy note. "expansions": every abbreviation you expanded, as short and long.',
      'Keep EVERY fact, number, name and formula; do not add new facts or remove any. Keep the same language. Plain text and "- " bullets only.',
      ...strict(a),
    ],
  },
  mnemonic: {
    id: 'mnemonic', label: 'Mnemonics', hint: 'Memory aids', structured: true, schema: MNEMONIC_SCHEMA,
    instructions: (a) => [
      'Make memory aids for the TERMS in INPUT, using the NOTE for what they mean.',
      '"mnemonics": 1-3 items; "terms" = the terms it covers in order, "kind" = "acronym", "sentence" or "rhyme", "mnemonic" = the memory aid (for an acronym or sentence, the first letters must match the terms in order). "analogies": for each term, one everyday analogy in 1-2 sentences.',
      'Plain text only. Same language as the note.',
      ...input(a),
    ],
  },
  imagenotes: {
    id: 'imagenotes', label: 'Image to notes', hint: 'Read a photo on-device', structured: true, schema: IMAGE_NOTES_SCHEMA,
    instructions: () => [
      'Read the photo of a whiteboard, slide or page. "title": a short title. "text": everything written in it as clean notes (headings and "- " bullets), copied as written. "unclear": words you could not read.',
      'Do not add anything that is not in the image. Plain text only.',
    ],
  },
  essay: {
    id: 'essay', label: 'Essay coach', hint: 'Feedback, never ghost-writing', structured: true, schema: ESSAY_SCHEMA,
    instructions: (a) => [
      INTEGRITY_RULE,
      'The NOTE is the student\'s draft. INPUT may hold the assignment prompt and a rubric.',
      '"strengths": what works. "improvements": specific issues, each with a short "quote" from the draft and a "suggestion" phrased as advice or a question, not replacement text. "rubric": for each rubric criterion in INPUT, "met" = "yes", "partly" or "no" with a comment. "outline": the student\'s own main points in order, as a skeleton. "questions": 2-3 questions to push their thinking.',
      ...input(a),
    ],
  },
};
