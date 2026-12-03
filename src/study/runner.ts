/**
 * StudyAI: runs student-mode tasks through the app's EXISTING pipeline.
 * Every call asks the same router (route()) for a decision and runs
 * HybridEngine.run() with the same fallback chain, so device-only notes stay
 * on-device, the Privacy Shield redacts before any cloud attempt, and each
 * result carries a truthful source badge and privacy receipt.
 *
 * What StudyAI adds on top: map-reduce over long notes (each section is routed
 * on its own), output validation, and the faithfulness guard (retry once with
 * stricter rules, then drop or flag anything that is not in the note).
 * It has no Firebase or DOM dependencies: the app and the self-test both use it.
 */
import type { RunOptions, RunResult } from '../ai/engine';
import type { ChainContext } from '../ai/fallback';
import type { RouteDecision } from '../ai/router';
import type { TaskArgs, TaskId } from '../ai/tasks';
import { splitSections } from './chunk';
import { indexSource, type SourceIndex } from './faithful';
import type { DetailLevel } from './prompts';
import { auditSheet, mergeSheets, normalizeSheet, sheetProblem, type Flagged, type Sheet } from './sheet';
import { checkFacts } from './faithful';
import { normalizeExplain, normalizeMark, normalizeQuiz, type Difficulty, type QuizQ, type Rejection } from './quiz';
import { norm } from './text';
import { normalizeDiagram, type Diagram, type DiagramKind } from './diagram';
import { normalizeProblems, type Problem } from './problems';

export interface Explanation {
  correct: string;
  wrong: string;
  example: string;
  /** Facts in the explanation that are not in the note (shown as a warning, never hidden). */
  unsupported: string[];
}

export interface StudyNote {
  id: string;
  title: string;
  body: string;
  private: boolean;
}

export interface AiDeps {
  run: (opts: RunOptions) => Promise<RunResult>;
  decide: (chars: number, privateNote: boolean) => RouteDecision;
  context: (chars: number) => ChainContext;
  /** Gemini Nano budget in characters (Remote Config on_device_max_chars, or a local override). */
  budget: () => number;
  /** Called after every successful AI call (the app logs counts-only Insights metadata here). */
  onResult?: (task: TaskId, result: RunResult, decision: RouteDecision, chars: number) => void;
  onStage?: (stage: string) => void;
  /** On-device-only image call (HybridEngine.imageOnDevice). Absent in environments without it. */
  image?: (prompt: string, image: { mimeType: string; data: string }, schema: object) => Promise<{ text: string; data: unknown; source: 'on_device' | 'in_cloud'; latencyMs: number }>;
}

/** A study result plus every AI call that produced it (for badges and receipts). */
export interface StudyRun<T> {
  data: T;
  results: RunResult[];
  /** How many sections the note was split into (1 = no map-reduce). */
  sections: number;
  /** Items removed because their facts are not in the note. */
  flagged: Flagged[];
  /** How many calls were retried with stricter rules. */
  strictRetries: number;
}

export class Blocked extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'Blocked';
  }
}

const NL = '\n';

/** Room left for instructions when packing sections (the router counts title + text). */
const SECTION_MARGIN = 60;

export class StudyAI {
  constructor(private readonly deps: AiDeps) {}

  /** One routed call. Extra note-derived input travels in args.question (shielded by the engine). */
  async call(task: TaskId, note: StudyNote, args: Partial<TaskArgs> & { body?: string }, validate?: RunOptions['validate']): Promise<RunResult> {
    const body = args.body ?? note.body;
    const chars = body.length + note.title.length + (args.question?.length ?? 0);
    const decision = this.deps.decide(chars, note.private);
    if (decision.blocked) throw new Blocked(decision.blocked);
    const result = await this.deps.run({
      task,
      args: { ...args, title: note.title, body },
      decision,
      context: this.deps.context(chars),
      validate,
      onStage: this.deps.onStage,
    });
    this.deps.onResult?.(task, result, decision, chars);
    return result;
  }

  sections(note: StudyNote): { text: string; heading?: string }[] {
    const max = this.deps.budget() - note.title.length - SECTION_MARGIN;
    return note.body.length + note.title.length <= this.deps.budget() ? [{ text: note.body }] : splitSections(note.body, max);
  }

  /**
   * Study sheet with map-reduce and the faithfulness guard.
   * Each section: generate → validate (engine hook) → fact-check against the
   * note → if anything is unsupported, retry once with STRICT rules and keep
   * the better answer → drop what is still unsupported (reported as flagged).
   */
  async sheet(note: StudyNote, level: DetailLevel): Promise<StudyRun<Sheet>> {
    const idx = indexSource(`${note.title}\n${note.body}`);
    const parts = this.sections(note);
    const results: RunResult[] = [];
    const sheets: Sheet[] = [];
    const flagged: Flagged[] = [];
    let strictRetries = 0;
    for (let i = 0; i < parts.length; i++) {
      if (parts.length > 1) this.deps.onStage?.(`Summarizing section ${i + 1} of ${parts.length}…`);
      const one = async (strict: boolean) => {
        const r = await this.call('sheet', note, { body: parts[i].text, level, strict }, sheetProblem);
        results.push(r);
        return auditSheet(normalizeSheet(r.data)!, idx);
      };
      let best = await one(false);
      if (best.flagged.length) {
        strictRetries++;
        this.deps.onStage?.('Some points were not in your notes: retrying with stricter rules…');
        try {
          const again = await one(true);
          if (again.flagged.length <= best.flagged.length) best = again;
        } catch {
          // keep the first answer; its unsupported items are already removed
        }
      }
      sheets.push(best.clean);
      flagged.push(...best.flagged);
    }
    return { data: mergeSheets(sheets, note.title), results, sections: parts.length, flagged, strictRetries };
  }

  /** The section of the note that contains a source sentence (keeps follow-up prompts small). */
  sectionFor(note: StudyNote, source: string): string {
    const parts = this.sections(note);
    if (parts.length === 1) return note.body;
    const key = norm(source).slice(0, 60);
    return parts.find((p) => norm(p.text).includes(key))?.text ?? source;
  }

  /**
   * Quiz in batches of up to 5 questions (small prompts suit Gemini Nano).
   * Long notes rotate through their sections. Questions whose source quote
   * is not in the note, or whose answer is not supported, are rejected; one
   * extra STRICT batch tops up if too many were rejected.
   */
  async quiz(note: StudyNote, opts: { count: number; difficulty: Difficulty; focus?: string[]; only?: 'mcq' | 'short' }): Promise<StudyRun<QuizQ[]> & { rejected: Rejection[] }> {
    const idx = this.index(note);
    const parts = this.sections(note);
    const results: RunResult[] = [];
    const questions: QuizQ[] = [];
    const rejected: Rejection[] = [];
    let strictRetries = 0;
    const batches = Math.ceil(opts.count / 5);
    const validate = (d: unknown) => (normalizeQuiz(d, idx).questions.length ? null : 'no question with a real source quote from the note');
    for (let b = 0; b < batches + 1 && questions.length < opts.count; b++) {
      const strict = b >= batches;
      if (strict) strictRetries++;
      this.deps.onStage?.(strict ? 'Some questions were not supported by your notes: retrying with stricter rules…' : `Writing questions ${questions.length + 1}-${Math.min(opts.count, questions.length + 5)} of ${opts.count}…`);
      const avoid = questions.map((q) => q.question).slice(-10);
      const inputText = [
        opts.focus?.length ? `FOCUS TOPICS: ${opts.focus.join(', ')}` : '',
        avoid.length ? ['DO NOT REPEAT THESE QUESTIONS:', ...avoid.map((q) => `- ${q}`)].join(NL) : '',
      ].filter(Boolean).join(NL);
      try {
        const r = await this.call('quiz', note, {
          body: parts[b % parts.length].text, count: Math.min(5, opts.count - questions.length), difficulty: opts.difficulty, strict, kind: opts.only,
          question: inputText || undefined,
        }, validate);
        results.push(r);
        const v = normalizeQuiz(r.data, idx);
        rejected.push(...v.rejected);
        for (const q of v.questions) if (!questions.some((x) => x.id === q.id) && questions.length < opts.count && (!opts.only || q.type === opts.only)) questions.push(q);
      } catch (err) {
        if (!questions.length && b >= batches - 1) throw err;
      }
    }
    if (!questions.length) throw new Error('No quiz question could be verified against your note. Try a longer note or another difficulty.');
    return { data: questions, results, sections: parts.length, flagged: [], strictRetries, rejected };
  }

  /** "Why not?" for a wrong answer (or "Why?" for a right one), generated on demand. */
  async explain(note: StudyNote, q: QuizQ, chosen: string, kind: 'why' | 'differently' | 'example'): Promise<{ data: Explanation; result: RunResult }> {
    const inputText = [`QUESTION: ${q.question}`, `CORRECT ANSWER: ${q.modelAnswer}`, `STUDENT CHOSE: ${chosen}`, `SOURCE: ${q.source}`].join(NL);
    const r = await this.call('explain', note, { body: this.sectionFor(note, q.source), question: inputText, kind }, (d) => (normalizeExplain(d) ? null : 'empty explanation'));
    const e = normalizeExplain(r.data)!;
    const idx = this.index(note);
    // Examples may be illustrative; the "why it is correct" part must stick to the note.
    const unsupported = checkFacts(e.correct, idx).unsupported;
    return { data: { ...e, unsupported }, result: r };
  }

  /** Marks a short answer against the model answer, with partial credit. */
  async mark(note: StudyNote, q: QuizQ, studentAnswer: string): Promise<{ data: { score: number; covered: string[]; missed: string[]; feedback: string }; result: RunResult }> {
    const inputText = [`QUESTION: ${q.question}`, `MODEL ANSWER: ${q.modelAnswer}`, `STUDENT ANSWER: ${studentAnswer}`].join(NL);
    const r = await this.call('mark', note, { body: q.source, question: inputText }, (d) => (normalizeMark(d) ? null : 'no score'));
    return { data: normalizeMark(r.data)!, result: r };
  }

  /** New wording for a missed question; the correct answer must survive. Null if the model could not. */
  async reword(note: StudyNote, q: QuizQ): Promise<QuizQ | null> {
    const inputText = [`QUESTION: ${q.question}`, `CORRECT ANSWER: ${q.modelAnswer}`].join(NL);
    try {
      const r = await this.call('reword', note, { body: q.source, question: inputText, kind: q.type }, (d) => (typeof (d as { question?: unknown })?.question === 'string' ? null : 'no question'));
      const d = r.data as { question: string; options?: unknown[]; answer?: number };
      const question = String(d.question).trim();
      if (!question || norm(question) === norm(q.question)) return null;
      if (q.type !== 'mcq') return { ...q, question };
      const options = (Array.isArray(d.options) ? d.options : []).map((o) => String(o).trim()).filter(Boolean);
      const at = options.findIndex((o) => norm(o) === norm(q.modelAnswer));
      if (options.length !== 4 || at < 0 || new Set(options.map(norm)).size !== 4) return { ...q, question };
      return { ...q, question, options, answer: at };
    } catch {
      return null;
    }
  }

  /**
   * Diagram JSON for one type. Validated (ids, at most 25 nodes, depth at most 4,
   * pie numbers from the note) and fact-checked; one stricter retry, then a
   * friendly error. Long notes use the selected text or their first section.
   */
  async diagram(note: StudyNote, kind: DiagramKind, text?: string): Promise<StudyRun<Diagram> & { problems: string[]; partial: boolean }> {
    const idx = this.index(note);
    const parts = this.sections(note);
    const body = text?.trim() ? text : parts[0].text;
    const results: RunResult[] = [];
    let last: string[] = [];
    for (const strict of [false, true]) {
      if (strict) this.deps.onStage?.('The diagram did not pass validation: retrying with stricter rules…');
      try {
        const r = await this.call('diagram', note, { body, kind, strict }, (d) => {
          const c = normalizeDiagram(kind, d, idx);
          return c.diagram ? null : c.problems.join('; ');
        });
        results.push(r);
        const c = normalizeDiagram(kind, r.data, idx);
        return {
          data: c.diagram!, results, sections: parts.length, strictRetries: strict ? 1 : 0, problems: c.problems,
          flagged: c.flagged.map((t) => ({ section: 'points' as const, text: t, reasons: ['not in your notes'] })),
          partial: !text?.trim() && parts.length > 1,
        };
      } catch (err) {
        if (err instanceof Blocked) throw err;
        last = [(err as Error).message];
      }
    }
    throw new Error(`Could not draw a valid ${kind === 'pie' ? 'pie chart (it needs numbers from your note that add up to a whole)' : 'diagram'} from this note. Try another type. (${last.join(' ').slice(0, 160)})`);
  }

  /**
   * "Explain this" for a selected passage. The passage is the prompt's note
   * text (routed and shielded like any note). Facts in the explanation must be
   * in the note; the analogy is labelled as an analogy and not fact-checked.
   */
  async explainSelection(note: StudyNote, passage: string, kind: 'simple' | 'eli5' | 'analogy'): Promise<{ explanation: string; analogy: string; unsupported: string[]; result: RunResult }> {
    const r = await this.call('explainSel', note, { body: passage, kind }, (d) => (typeof (d as { explanation?: unknown })?.explanation === 'string' && (d as { explanation: string }).explanation.trim() ? null : 'empty explanation'));
    const d = r.data as { explanation: string; analogy?: string };
    const clean = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
    const explanation = clean(d.explanation);
    return { explanation, analogy: kind === 'analogy' || d.analogy ? clean(d.analogy) : '', unsupported: checkFacts(explanation, this.index(note)).unsupported, result: r };
  }

  /** Practice problems: new numbers, but the method must be quoted from the note. One stricter retry. */
  async problems(note: StudyNote, count = 3): Promise<StudyRun<Problem[]> & { rejected: string[] }> {
    const idx = this.index(note);
    const parts = this.sections(note);
    const results: RunResult[] = [];
    let rejected: string[] = [];
    for (const strict of [false, true]) {
      try {
        const r = await this.call('problems', note, { body: parts[0].text, count, strict }, (d) => (normalizeProblems(d, idx).problems.length ? null : 'no problem based on a method quoted from the note'));
        results.push(r);
        const v = normalizeProblems(r.data, idx);
        rejected = v.rejected;
        return { data: v.problems, results, sections: parts.length, flagged: [], strictRetries: strict ? 1 : 0, rejected };
      } catch (err) {
        if (err instanceof Blocked || strict) throw err;
        this.deps.onStage?.('Retrying with stricter rules…');
      }
    }
    throw new Error('unreachable');
  }

  /**
   * Image input: asks the existing router as if for a device-only note (images cannot be
   * redacted, so they may never reach the cloud), then calls the on-device-only engine path.
   */
  async imageCall(prompt: string, image: { mimeType: string; data: string }, schema: object) {
    const d = this.deps.decide(prompt.length, true);
    if (d.blocked) throw new Blocked(`Image features run only on this device with Gemini Nano. ${d.blocked}`);
    if (!this.deps.image) throw new Blocked('Image input is not available in this environment.');
    return this.deps.image(prompt, image, schema);
  }

  /** The router's decision for a hypothetical call (used to keep device-only text out of blocked or cloud paths). */
  routeFor(chars: number, privateNote: boolean): RouteDecision {
    return this.deps.decide(chars, privateNote);
  }

  index(note: StudyNote): SourceIndex {
    return indexSource(`${note.title}\n${note.body}`);
  }
}
