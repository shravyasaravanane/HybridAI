/**
 * Stand-in models for student-mode tests. Like the SDK, each model reports
 * inferenceSource from its mode; ONLY_ON_DEVICE throws when there is no Nano.
 * A handler receives the response schema (to know which task it is), the
 * NOTE section, the full prompt and the mode, and returns JSON.
 */
import { InferenceMode, type HybridParams } from 'firebase/ai';
import type { ModelFactory, ModelLike } from '../../src/ai/engine';

export interface Call {
  mode: InferenceMode;
  prompt: string;
  schema: unknown;
}

export interface StudentFakeOptions {
  nano: boolean;
  handler: (schema: unknown, note: string, prompt: string, mode: InferenceMode) => unknown;
  calls?: Call[];
}

export const noteOf = (prompt: string) => prompt.split('"""')[1]?.trim() ?? '';
export const inputOf = (prompt: string) => prompt.match(/^INPUT:\s*([\s\S]*?)\n(?:NOTE TITLE:|$)/m)?.[1]?.trim() ?? '';

export function fakeStudent(opts: StudentFakeOptions): ModelFactory {
  return (params: HybridParams): ModelLike => {
    const schema = params.onDeviceParams?.promptOptions?.responseConstraint;
    const source = params.mode === InferenceMode.ONLY_IN_CLOUD ? 'in_cloud' : params.mode === InferenceMode.ONLY_ON_DEVICE ? 'on_device' : opts.nano ? 'on_device' : 'in_cloud';
    const respond = (input: string | unknown[]) => {
      // Multimodal calls pass [text, imagePart]: the text part is the prompt.
      const prompt = typeof input === 'string' ? input : String(input.find((x) => typeof x === 'string') ?? '');
      opts.calls?.push({ mode: params.mode, prompt, schema });
      if (params.mode === InferenceMode.ONLY_ON_DEVICE && !opts.nano) throw new Error('on-device model is not available');
      const out = opts.handler(schema, noteOf(prompt), prompt, params.mode);
      const text = typeof out === 'string' ? out : JSON.stringify(out);
      return { text: () => text, inferenceSource: source };
    };
    return {
      initializeDeviceModel: async () => {},
      generateContent: (async (prompt: string) => ({ response: respond(prompt) })) as unknown as ModelLike['generateContent'],
      generateContentStream: (async (prompt: string) => {
        const r = respond(prompt);
        const text = r.text();
        async function* stream() {
          yield { text: () => text, inferenceSource: r.inferenceSource };
        }
        return { stream: stream(), response: Promise.resolve(r) };
      }) as unknown as ModelLike['generateContentStream'],
    };
  };
}

/** A faithful study sheet built from the note's own sentences. */
export function sheetFromNote(note: string): Record<string, unknown> {
  const sentences = note.split(/\n+|(?<=[.!?।])\s+/u).map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter((s) => s.length > 3);
  const concepts = sentences
    .map((s) => s.match(/^([^:]{2,40}):\s+(.+)$/))
    .filter((m): m is RegExpMatchArray => Boolean(m))
    .slice(0, 4)
    .map((m) => ({ term: m[1].trim(), explain: m[2].trim() }));
  return {
    title: 'Notes', tldr: sentences[0] ?? '', points: sentences.slice(0, 3), concepts, definitions: [], formulas: [],
    examples: [], processes: [], comparisons: [], exam: sentences.filter((s) => /exam|midterm|quiz/i.test(s)).slice(0, 2), questions: [],
  };
}
