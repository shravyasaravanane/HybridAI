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

export type StudentTaskId = 'sheet';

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
