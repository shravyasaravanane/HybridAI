/**
 * The AI actions Tandem Notes offers. Each task builds a single self-contained
 * prompt (Gemini Nano on Chrome receives message contents only, so the
 * instructions live in the prompt itself and behave identically on-device and
 * in the cloud). Structured tasks share one JSON Schema used both as the
 * on-device `responseConstraint` and the cloud `responseJsonSchema`.
 */

import { STUDENT_TASKS, type DetailLevel, type StudentTaskId } from '../study/prompts';
import { TOOL_TASKS, type ToolTaskId } from '../study/prompts-tier';
import { TIER2_TASKS, type Tier2TaskId } from '../study/prompts-tier2';

export type CoreTaskId = 'summarize' | 'actions' | 'tags' | 'rewrite' | 'ask' | 'study';
/** Core note actions plus the student-mode tasks (src/study/prompts.ts). All share one router and engine. */
export type TaskId = CoreTaskId | StudentTaskId | ToolTaskId | Tier2TaskId;

export type Tone = 'clearer' | 'concise' | 'formal' | 'friendly';

export interface TaskArgs {
  title: string;
  body: string;
  tone?: Tone;
  question?: string;
  /** True when placeholders like [PERSON_1] are present (Privacy Shield active). */
  shielded?: boolean;
  /** Student tasks: detail level of a study sheet. */
  level?: DetailLevel;
  /** Student tasks: how many items to generate. */
  count?: number;
  /** Student tasks: quiz difficulty. */
  difficulty?: 'easy' | 'medium' | 'hard';
  /** Student tasks: variant (diagram type, explanation style). */
  kind?: string;
  /** Student tasks: retry with stricter "only facts from the note" rules. */
  strict?: boolean;
}

export interface TaskDef {
  id: TaskId;
  label: string;
  hint: string;
  structured: boolean;
  schema?: object;
  /** Default instruction lines; Remote Config `prompt_templates` can override them. */
  instructions(args: TaskArgs): string[];
}

/** Per-task instruction overrides from Remote Config. Supports {tone} and {question}. */
export type PromptTemplates = Partial<Record<TaskId, string>>;

export interface ActionItem {
  task: string;
  owner?: string;
  due?: string;
}

export interface Flashcard {
  front: string;
  back: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  /** Index into options. */
  answer: number;
  explain?: string;
}

export interface StudySet {
  flashcards: Flashcard[];
  quiz: QuizQuestion[];
}

export interface TagsResult {
  title: string;
  tags: string[];
}

const PLACEHOLDER_RULE =
  'The text contains privacy placeholders such as [PERSON_1] or [EMAIL_2]. Keep every placeholder exactly as written and never guess what it stands for.';

function wrap(args: TaskArgs, instructions: string[]): string {
  return [
    ...instructions,
    ...(args.shielded ? [PLACEHOLDER_RULE] : []),
    '',
    `NOTE TITLE: ${args.title || '(untitled)'}`,
    'NOTE:',
    '"""',
    args.body,
    '"""',
  ].join('\n');
}

export const ACTIONS_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          task: { type: 'string' },
          owner: { type: 'string' },
          due: { type: 'string' },
        },
        required: ['task'],
      },
    },
  },
  required: ['items'],
} as const;

/** Study mode: same schema for Gemini Nano (responseConstraint) and the cloud (responseJsonSchema). */
export const STUDY_SCHEMA = {
  type: 'object',
  properties: {
    flashcards: {
      type: 'array',
      items: {
        type: 'object',
        properties: { front: { type: 'string' }, back: { type: 'string' } },
        required: ['front', 'back'],
      },
    },
    quiz: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          answer: { type: 'integer' },
          explain: { type: 'string' },
        },
        required: ['question', 'options', 'answer'],
      },
    },
  },
  required: ['flashcards', 'quiz'],
} as const;

export const TAGS_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'tags'],
} as const;

const TONE_TEXT: Record<Tone, string> = {
  clearer: 'clearer and better organized, fixing grammar and spelling',
  concise: 'about half as long while keeping every important fact',
  formal: 'more formal and professional',
  friendly: 'warmer and more friendly',
};

const CORE_TASKS: Record<CoreTaskId, TaskDef> = {
  summarize: {
    id: 'summarize',
    label: 'Summarize',
    hint: '3-5 bullet TL;DR',
    structured: false,
    instructions: () => [
      'Summarize the note below as 3 to 5 short Markdown bullet points ("- ").',
      'If the note is very short, use fewer bullets rather than adding anything that is not in the note.',
      'Lead with the single most important point. Use only facts from the note. Output only the bullets.',
    ],
  },
  actions: {
    id: 'actions',
    label: 'Action items',
    hint: 'Extract to-dos as a checklist',
    structured: true,
    schema: ACTIONS_SCHEMA,
    instructions: () => [
      'Extract every concrete action item, task or follow-up from the note below.',
      'For each, give a short imperative "task"; include "owner" and "due" only if the note states them.',
      'If there are no action items, return an empty list.',
    ],
  },
  tags: {
    id: 'tags',
    label: 'Title & tags',
    hint: 'Auto-title and 3-5 tags',
    structured: true,
    schema: TAGS_SCHEMA,
    instructions: () => [
      'Propose a specific title for the note below (max 8 words) and 3 to 5 lowercase topic tags (one or two words each, no "#").',
    ],
  },
  rewrite: {
    id: 'rewrite',
    label: 'Rewrite',
    hint: 'Polish the note in a chosen tone',
    structured: false,
    instructions: (a) => [
      `Rewrite the note below to be ${TONE_TEXT[a.tone ?? 'clearer']}.`,
      'Keep the same language, facts, names and Markdown structure.',
      'Output only the rewritten note text: no preamble, no title, no "NOTE" labels and no quotation marks around it.',
    ],
  },
  ask: {
    id: 'ask',
    label: 'Ask the note',
    hint: 'Q&A grounded in this note',
    structured: false,
    instructions: (a) => [
      'Answer the QUESTION using only information in the note below. Be brief (at most 4 sentences).',
      'If the note does not contain the answer, say "The note doesn\'t say." and nothing else.',
      `QUESTION: ${a.question ?? ''}`,
    ],
  },
  study: {
    id: 'study',
    label: 'Study mode',
    hint: 'Flashcards + a 3-question quiz',
    structured: true,
    schema: STUDY_SCHEMA,
    instructions: () => [
      'Turn the note below into study material, using only facts from the note.',
      'Write 5 to 6 flashcards: "front" is a short question or term, "back" is a one-sentence answer.',
      'Write exactly 3 multiple-choice questions, each with 4 short "options", the index (0 to 3) of the correct option as "answer", and a one-sentence "explain".',
    ],
  },
};

export const TASKS: Record<TaskId, TaskDef> = { ...CORE_TASKS, ...STUDENT_TASKS, ...TOOL_TASKS, ...TIER2_TASKS };

const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Validates model output for Study mode: keeps only complete flashcards and
 * quiz questions with 2 to 5 distinct options and a valid answer index.
 * Returns null when nothing usable remains (the engine then shows a message).
 */
export function normalizeStudy(raw: unknown): StudySet | null {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const flashcards: Flashcard[] = (Array.isArray(o.flashcards) ? o.flashcards : [])
    .map((c) => ({ front: clean((c as Flashcard)?.front, 200), back: clean((c as Flashcard)?.back, 400) }))
    .filter((c) => c.front && c.back)
    .slice(0, 10);
  const quiz: QuizQuestion[] = [];
  for (const q of Array.isArray(o.quiz) ? o.quiz : []) {
    const item = q as Record<string, unknown>;
    const question = clean(item?.question, 300);
    const options = (Array.isArray(item?.options) ? item.options : []).map((x) => clean(x, 160)).filter(Boolean);
    const answer = typeof item?.answer === 'number' ? Math.trunc(item.answer) : -1;
    if (!question || options.length < 2 || options.length > 5 || new Set(options).size !== options.length) continue;
    if (answer < 0 || answer >= options.length) continue;
    quiz.push({ question, options, answer, explain: clean(item?.explain, 300) || undefined });
    if (quiz.length === 5) break;
  }
  return flashcards.length || quiz.length ? { flashcards, quiz } : null;
}

/**
 * Builds the full prompt for a task. A Remote Config template replaces only the
 * instruction lines; the note itself and the placeholder rule are always added
 * by wrap(), so a bad template can never drop the note or break redaction.
 */
export function buildPrompt(task: TaskId, args: TaskArgs, templates?: PromptTemplates): string {
  const tpl = templates?.[task]?.trim();
  if (!tpl) return wrap(args, TASKS[task].instructions(args));
  const lines = tpl
    .replace(/\{tone\}/g, TONE_TEXT[args.tone ?? 'clearer'])
    .replace(/\{question\}/g, args.question ?? '')
    .split('\n');
  if (task === 'ask' && !tpl.includes('{question}')) lines.push(`QUESTION: ${args.question ?? ''}`);
  return wrap(args, lines);
}

const MAX_TEMPLATE_CHARS = 2000;

/** Parses the `prompt_templates` Remote Config JSON. Invalid input is ignored, never fatal. */
export function parseTemplates(raw: string | undefined): PromptTemplates {
  if (!raw?.trim()) return {};
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const out: PromptTemplates = {};
    for (const id of Object.keys(TASKS) as TaskId[]) {
      const v = obj?.[id];
      if (typeof v === 'string' && v.trim() && v.length <= MAX_TEMPLATE_CHARS) out[id] = v;
    }
    return out;
  } catch {
    console.warn('[remote-config] prompt_templates is not valid JSON; using built-in prompts');
    return {};
  }
}

/**
 * Removes echoes of the prompt scaffolding that models sometimes copy into
 * text answers (seen in the self-test: Rewrite returned
 * 'NOTE TITLE: ... NOTE: """ ... """'). Safe on normal answers.
 */
export function cleanTextOutput(text: string): string {
  let t = text.replace(/^\s*NOTE TITLE:[^\n]*\n/i, '').replace(/^\s*NOTE:\s*\n/i, '');
  const fenced = t.match(/^\s*"""\s*\n?([\s\S]*?)\n?\s*"""\s*$/);
  if (fenced) t = fenced[1];
  return t === text ? text : t.trim();
}

/** Parses model JSON defensively (models occasionally wrap JSON in code fences). */
export function parseJson<T>(text: string): T | null {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]) as T;
    } catch {
      return null;
    }
  }
}
