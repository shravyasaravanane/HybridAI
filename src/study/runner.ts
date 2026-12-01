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

  index(note: StudyNote): SourceIndex {
    return indexSource(`${note.title}\n${note.body}`);
  }
}
