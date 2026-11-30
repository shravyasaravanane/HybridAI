/**
 * Stand-in for Gemini Nano + cloud Gemini for unit tests. It answers from the
 * NOTE section of the real prompt the engine builds, keeps privacy
 * placeholders, and reports inferenceSource like the SDK does.
 */
import { InferenceMode, type HybridParams } from 'firebase/ai';
import type { ModelFactory, ModelLike } from '../../src/ai/engine';
import { ACTIONS_SCHEMA, STUDY_SCHEMA, TAGS_SCHEMA } from '../../src/ai/tasks';
import { ENTITY_SCHEMA } from '../../src/ai/privacy';

export interface FakeOptions {
  /** Whether PREFER_ON_DEVICE runs on-device (Nano present) or goes to the cloud. */
  nano: boolean;
  /** Override the text answer (e.g. to inject LaTeX or loops). */
  textOverride?: (prompt: string) => string;
  /** Never resolve (timeout tests). */
  hang?: boolean;
  /** Called for every request: (mode, prompt). */
  onCall?: (mode: InferenceMode, prompt: string) => void;
}

const noteOf = (prompt: string) => prompt.split('"""')[1]?.trim() ?? '';

function answer(params: HybridParams, prompt: string, opts: FakeOptions): string {
  const schema = params.onDeviceParams?.promptOptions?.responseConstraint;
  const note = noteOf(prompt);
  if (schema === ENTITY_SCHEMA) {
    const ents = [
      ['Priya Sharma', 'PERSON'], ['1180 Harbor Street', 'ADDRESS'], ['Lakeview Dental Clinic', 'ORG'], ['Martin Okafor', 'PERSON'],
    ].filter(([t]) => note.includes(t)).map(([text, type]) => ({ text, type }));
    return JSON.stringify({ entities: ents });
  }
  if (schema === ACTIONS_SCHEMA) {
    const items = note.split('\n').filter((l) => /^- \[ \]|^- /.test(l.trim())).map((l) => ({ task: l.replace(/^-\s*(\[ \]\s*)?/, '').trim() }));
    return JSON.stringify({ items: items.length ? items : [{ task: 'Review the note' }] });
  }
  if (schema === TAGS_SCHEMA) return JSON.stringify({ title: note.split(/[.\n]/)[0].slice(0, 60) || 'Untitled', tags: ['notes', 'study', 'review'] });
  if (schema === STUDY_SCHEMA) {
    return JSON.stringify({
      flashcards: [{ front: 'What is in the note?', back: note.slice(0, 60) || 'Nothing' }, { front: 'Key idea?', back: note.slice(0, 40) || 'Nothing' }],
      quiz: [{ question: 'Is this from the note?', options: ['Yes', 'No', 'Maybe', 'Unsure'], answer: 0, explain: 'It is.' }],
    });
  }
  if (opts.textOverride) return opts.textOverride(prompt);
  if (/QUESTION:/.test(prompt)) {
    const q = prompt.match(/QUESTION: (.*)/)?.[1] ?? '';
    if (/email/i.test(q)) return 'The email is [EMAIL_1].';
    if (/starvation/i.test(q)) return 'Aging fixes starvation.';
    if (/molar mass/i.test(q)) return 'The molar mass of water is 18 g/mol.';
    if (/counsellor/i.test(q)) return 'On Thursday.';
    return "The note doesn't say.";
  }
  if (/^Rewrite/m.test(prompt)) return note;
  // Summarize: up to 3 sentences as bullets, in the note's own words.
  const sentences = note.split(/(?<=[.!?।])\s+/).filter(Boolean).slice(0, 3);
  return (sentences.length ? sentences : [note]).map((s) => `- ${s.replace(/\n/g, ' ')}`).join('\n');
}

export function fakeGemini(opts: FakeOptions): ModelFactory {
  return (params: HybridParams): ModelLike => {
    const sourceFor = () =>
      params.mode === InferenceMode.ONLY_IN_CLOUD ? 'in_cloud' : params.mode === InferenceMode.ONLY_ON_DEVICE ? 'on_device' : opts.nano ? 'on_device' : 'in_cloud';
    const respond = (prompt: string) => {
      opts.onCall?.(params.mode, prompt);
      if (params.mode === InferenceMode.ONLY_ON_DEVICE && !opts.nano) throw new Error('on-device model is not available');
      const text = answer(params, prompt, opts);
      return { text: () => text, inferenceSource: sourceFor() };
    };
    const hang = <T>() => new Promise<T>(() => {});
    return {
      initializeDeviceModel: async () => {},
      generateContent: (async (prompt: string) => (opts.hang ? hang() : { response: respond(prompt) })) as unknown as ModelLike['generateContent'],
      generateContentStream: (async (prompt: string) => {
        if (opts.hang) return hang();
        const r = respond(prompt);
        const text = r.text();
        async function* stream() {
          for (let i = 0; i < text.length; i += 12) yield { text: () => text.slice(i, i + 12), inferenceSource: r.inferenceSource };
        }
        return { stream: stream(), response: Promise.resolve(r) };
      }) as unknown as ModelLike['generateContentStream'],
    };
  };
}
