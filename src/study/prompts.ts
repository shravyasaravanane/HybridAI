/**
 * Student-mode AI tasks. They plug into the existing TASKS table, so every
 * call goes through the same router, fallback chain, Privacy Shield, badges
 * and receipts as Summarize.
 *
 * Written for Gemini Nano's small context: short instructions, a fixed JSON
 * format (the same JSON Schema is the on-device responseConstraint and the
 * cloud responseJsonSchema), one tiny example, and "only facts from the note".
 *
 * Any extra text derived from the note (a quiz question, the chosen answer,
 * focus topics) is passed in `args.question`, which the engine already
 * redacts with the Privacy Shield before any cloud attempt.
 */
import type { TaskArgs, TaskDef } from '../ai/tasks';

export type StudentTaskId = 'sheet' | 'quiz' | 'explain' | 'mark' | 'reword' | 'diagram' | 'explainSel' | 'problems';

export type DetailLevel = 'quick' | 'sheet' | 'simple';

const str = { type: 'string' } as const;
const strList = { type: 'array', items: str } as const;
const obj = (props: Record<string, unknown>, required: string[]) => ({ type: 'object', properties: props, required });

export const SHEET_SCHEMA = obj({
  title: str,
  tldr: str,
  points: strList,
  concepts: { type: 'array', items: obj({ term: str, explain: str }, ['term', 'explain']) },
  definitions: { type: 'array', items: obj({ term: str, meaning: str }, ['term', 'meaning']) },
  formulas: { type: 'array', items: obj({ formula: str, meaning: str }, ['formula']) },
  examples: strList,
  processes: { type: 'array', items: obj({ name: str, steps: strList }, ['name', 'steps']) },
  comparisons: { type: 'array', items: obj({ items: str, difference: str }, ['items', 'difference']) },
  exam: strList,
  questions: strList,
}, ['title', 'tldr']);

/** Rules shared by every student task. */
export const FAITHFUL_RULES = [
  'Use ONLY facts written in the note. Never add outside knowledge.',
  'Copy numbers, names, dates, formulas and technical terms exactly as the note writes them.',
  'Write in the same language as the note. Plain text only: no Markdown, no LaTeX, no "$" around variables.',
];

export const STRICT_RULE =
  'STRICT: a previous answer contained facts that are not in the note. Use only words and numbers that appear in the note. Leave a field empty rather than guess.';

const strict = (a: TaskArgs) => (a.strict ? [STRICT_RULE] : []);
/** Note-derived input (already redacted by the Privacy Shield before any cloud call). */
const input = (a: TaskArgs) => (a.question ? ['INPUT:', a.question] : []);

export const QUIZ_SCHEMA = obj({
  questions: {
    type: 'array',
    items: obj({
      type: str, question: str, options: strList, answer: { type: 'integer' }, model_answer: str, source: str, topic: str, skill: str,
    }, ['type', 'question', 'source']),
  },
}, ['questions']);

export const EXPLAIN_SCHEMA = obj({ why_correct: str, why_wrong: str, example: str }, ['why_correct']);
export const MARK_SCHEMA = obj({ score: { type: 'number' }, covered: strList, missed: strList, feedback: str }, ['score', 'feedback']);
export const REWORD_SCHEMA = obj({ question: str, options: strList, answer: { type: 'integer' } }, ['question']);

export const DIAGRAM_SCHEMA = obj({
  title: str,
  nodes: { type: 'array', items: obj({ id: str, label: str, parent: str, value: { type: 'number' }, when: str, source: str }, ['id', 'label']) },
  links: { type: 'array', items: obj({ from: str, to: str, label: str }, ['from', 'to']) },
  columns: strList,
  rows: { type: 'array', items: obj({ label: str, cells: strList }, ['label', 'cells']) },
}, ['title', 'nodes']);

const DIAGRAM_KIND: Record<string, string> = {
  mindmap: 'MIND MAP: "nodes" with "id", "label" (1-5 words), "parent" ("" for the ONE central topic, else the parent id). Central topic, 3-6 branches, up to 3 sub-branches each. At most 20 nodes and 3 levels.',
  pie: 'PIE CHART: only numbers written in the note that are parts of one whole (percentages or shares). Each node: "label", "value" (the number exactly as written, without %), "source". If the note has no such numbers, return "nodes": [].',
  flow: 'FLOWCHART: "nodes" = the steps of the main process in order ("label" max 8 words). Use "links" only for branches or loops.',
  timeline: 'TIMELINE: "nodes" = events in time order, each with "when" (date or year exactly as in the note) and "label" (max 8 words).',
  table: 'COMPARE TABLE: "columns" = the 2-4 things the note compares (their names), "rows" = aspects, each with "label" and "cells" (one short phrase per column, "" if the note does not say). "nodes": [].',
  concept: 'CONCEPT MAP: "nodes" = 4-12 key concepts ("id", "label" 1-4 words); "links" = "from" and "to" ids with a "label" verb phrase such as "causes" or "is a type of".',
};

export const EXPLAIN_SEL_SCHEMA = obj({ explanation: str, analogy: str }, ['explanation']);

const EXPLAIN_STYLE: Record<string, string> = {
  simple: 'Explain the passage in simple, clear words for a first-year student in 3-5 sentences. Keep the technical terms and define them.',
  eli5: 'Explain the passage like I am 5: very short sentences, everyday words, one idea at a time (3-5 sentences). Keep the key term itself.',
  analogy: 'Explain the passage in 2-3 plain sentences, then give one everyday "analogy" (2 sentences) that matches how it works.',
};

export const PROBLEMS_SCHEMA = obj({
  problems: { type: 'array', items: obj({ problem: str, steps: strList, answer: str, based_on: str }, ['problem', 'steps', 'answer', 'based_on']) },
}, ['problems']);

const DIFFICULTY: Record<string, string> = {
  easy: 'EASY: mostly recall of facts and definitions stated in the note.',
  medium: 'MEDIUM: half recall, half "apply it" (use a rule or idea from the note on a case the note describes).',
  hard: 'HARD: mostly "apply it" and compare questions; distractors are common misconceptions.',
};

const QUIZ_EXAMPLE =
  'Example item: {"type":"mcq","question":"What fixes starvation in priority scheduling?","options":["Aging","FCFS","A larger quantum","Paging"],"answer":0,' +
  '"model_answer":"Aging","source":"Aging fixes starvation by slowly raising the priority of waiting processes.","topic":"Priority scheduling","skill":"recall"}';

const SHEET_LEVEL: Record<DetailLevel, string[]> = {
  quick: [
    'Make a QUICK summary: "points" = 3 to 5 short sentences, most important first. Fewer if the note is short.',
    'Fill "title" and "tldr" (one sentence). Leave every other list empty.',
  ],
  sheet: [
    'Make a STUDY SHEET a student can revise from without the note. Fill each field only if the note has it, else return []:',
    'tldr: one sentence. concepts: term + 1-2 sentence explanation. definitions: term + meaning. formulas: formula exactly as written + what it means.',
    'examples: worked examples from the note. processes: name + ordered steps. comparisons: "A vs B" + the difference.',
    'exam: likely exam points (what the note stresses, rules of thumb, "on the exam"). questions: things the note leaves open or unclear.',
  ],
  simple: [
    'EXPLAIN SIMPLY for a first-year student: "tldr" in everyday words, "concepts" = each key term (keep the term itself) explained in 1-2 plain sentences.',
    'Keep every fact from the note unchanged. Leave other lists empty unless the note has a formula or process worth keeping.',
  ],
};

const SHEET_EXAMPLE =
  'Example. Note: "Osmosis: water moves from low to high solute concentration. Example: a raisin swells in water." Output: ' +
  '{"title":"Osmosis","tldr":"Water moves toward higher solute concentration.","points":[],"concepts":[{"term":"Osmosis","explain":"Water moves from low to high solute concentration."}],' +
  '"definitions":[],"formulas":[],"examples":["A raisin swells in water."],"processes":[],"comparisons":[],"exam":[],"questions":[]}';

export const STUDENT_TASKS: Record<StudentTaskId, TaskDef> = {
  problems: {
    id: 'problems',
    label: 'Practice problems',
    hint: 'Similar worked problems',
    structured: true,
    schema: PROBLEMS_SCHEMA,
    instructions: (a) => [
      `Write ${a.count ?? 3} practice problems like the worked examples, formulas or methods in the note, each with NEW numbers.`,
      'Each: "problem" (one clear question), "steps" (2-6 short solution steps that use the method from the note; show the arithmetic), "answer" (the final result), "based_on" (one sentence copied word for word from the note whose method it uses).',
      'Check every calculation twice. Use only methods and formulas that are in the note.',
      'Write in the same language as the note. Plain text only: no LaTeX; write powers as x^2.',
      ...strict(a),
    ],
  },
  explainSel: {
    id: 'explainSel',
    label: 'Explain this',
    hint: 'Explain the selected text',
    structured: true,
    schema: EXPLAIN_SEL_SCHEMA,
    instructions: (a) => [
      EXPLAIN_STYLE[a.kind ?? 'simple'] ?? EXPLAIN_STYLE.simple,
      'The NOTE below is the passage the student selected. "explanation" must only use facts from it; "analogy" is optional and must be clearly an everyday comparison.',
      ...FAITHFUL_RULES,
    ],
  },
  diagram: {
    id: 'diagram',
    label: 'Diagram',
    hint: 'Mind map, chart, flowchart…',
    structured: true,
    schema: DIAGRAM_SCHEMA,
    instructions: (a) => [
      `Turn the note into data for a ${DIAGRAM_KIND[a.kind ?? 'mindmap'] ?? DIAGRAM_KIND.mindmap}`,
      'Give every node a "source": one sentence copied word for word from the note. "title": the diagram title.',
      ...FAITHFUL_RULES,
      ...strict(a),
    ],
  },
  quiz: {
    id: 'quiz',
    label: 'Quiz',
    hint: 'Questions with sources',
    structured: true,
    schema: QUIZ_SCHEMA,
    instructions: (a) => [
      a.kind === 'mcq' || a.kind === 'short'
        ? `Write ${a.count ?? 5} quiz questions about the note, ALL of type "${a.kind}"${a.kind === 'mcq' ? ' (exactly 4 options, one correct)' : ' (a written answer of 1-3 sentences; give a full "model_answer")'}.`
        : `Write ${a.count ?? 5} quiz questions about the note. Mix types: "mcq" (exactly 4 options, one correct), "tf" (options ["True","False"]) and "short" (a short written answer).`,
      DIFFICULTY[a.difficulty ?? 'medium'],
      'Each item: "answer" = index of the correct option (mcq/tf), "model_answer" = the correct answer in words, "source" = ONE sentence copied word for word from the note that proves the answer, "topic" = 1-3 words, "skill" = "recall" or "apply".',
      'Only ask what the note answers. Wrong options must be clearly wrong according to the note.',
      ...FAITHFUL_RULES,
      ...strict(a),
      QUIZ_EXAMPLE,
      ...input(a),
    ],
  },
  explain: {
    id: 'explain',
    label: 'Why not?',
    hint: 'Explain a quiz answer',
    structured: true,
    schema: EXPLAIN_SCHEMA,
    instructions: (a) => [
      'A student answered a quiz question about the note. INPUT has the question, the correct answer, what the student chose and the source sentence.',
      'Talk to the student directly as "you" (never "the student"). Be kind and specific.',
      a.kind === 'example'
        ? 'Give "example": one short concrete example of the correct idea, taken from the note if it has one. Also fill "why_correct" in one sentence.'
        : a.kind === 'differently'
          ? 'Explain it differently: "why_correct" uses a fresh angle or simple analogy in 2 sentences; "why_wrong" names the misconception in 1 sentence.'
          : '"why_correct": why the correct answer is right, in 1-2 sentences using the note\x27s own words. "why_wrong": why the student\x27s choice is wrong, naming the likely misconception, in 1-2 sentences.',
      ...FAITHFUL_RULES,
      ...input(a),
    ],
  },
  mark: {
    id: 'mark',
    label: 'Mark answer',
    hint: 'Short-answer marking',
    structured: true,
    schema: MARK_SCHEMA,
    instructions: (a) => [
      'Mark the STUDENT ANSWER against the MODEL ANSWER (INPUT) using the note. Give partial credit.',
      '"score" from 0 to 1 (0, 0.25, 0.5, 0.75 or 1). "covered" = key ideas the student got. "missed" = key ideas missing or wrong. "feedback" = one sentence like "You covered X but missed Y".',
      'Ignore spelling and grammar. Same meaning in other words is correct.',
      'Write in the same language as the note. Plain text only.',
      ...input(a),
    ],
  },
  reword: {
    id: 'reword',
    label: 'Reword question',
    hint: 'Ask a missed question again',
    structured: true,
    schema: REWORD_SCHEMA,
    instructions: (a) => [
      'Rewrite the quiz question in INPUT with different wording that tests the same fact, so the CORRECT ANSWER stays correct.',
      a.kind === 'mcq'
        ? 'Return "question", 4 "options" (include the CORRECT ANSWER text exactly, and 3 new wrong options) and "answer" = index of the correct option.'
        : 'Return only "question".',
      ...FAITHFUL_RULES,
      ...input(a),
    ],
  },
  sheet: {
    id: 'sheet',
    label: 'Study sheet',
    hint: 'Concepts, formulas, exam points',
    structured: true,
    schema: SHEET_SCHEMA,
    instructions: (a) => [
      ...SHEET_LEVEL[a.level ?? 'sheet'],
      ...FAITHFUL_RULES,
      ...strict(a),
      SHEET_EXAMPLE,
    ],
  },
};
