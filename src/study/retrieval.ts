/**
 * Local retrieval over all notes for "Chat with my notes": every sentence is
 * indexed on this device and ranked with BM25 over stemmed content words,
 * plus a small boost for matching note titles and for neighbouring sentences
 * (context). No embeddings, no network. Pure and unit-tested.
 */
import { contentWords, sentences, stem } from './text';

export interface RNote {
  id: string;
  title: string;
  body: string;
  private: boolean;
}

export interface Sentence {
  /** Citation id shown to the model and the student, e.g. "S3". */
  id: string;
  noteId: string;
  noteTitle: string;
  private: boolean;
  text: string;
  /** Position inside its note. */
  pos: number;
}

export interface Hit extends Sentence {
  score: number;
}

const K1 = 1.2;
const B = 0.75;

export interface Index {
  docs: { s: Sentence; terms: Map<string, number>; len: number; title: Set<string> }[];
  df: Map<string, number>;
  avgLen: number;
}

export function buildIndex(notes: RNote[]): Index {
  const docs: Index['docs'] = [];
  const df = new Map<string, number>();
  for (const n of notes) {
    const title = new Set(contentWords(n.title).map(stem));
    sentences(n.body).forEach((text, pos) => {
      const toks = contentWords(text).map(stem);
      if (!toks.length) return;
      const terms = new Map<string, number>();
      for (const t of toks) terms.set(t, (terms.get(t) ?? 0) + 1);
      for (const t of terms.keys()) df.set(t, (df.get(t) ?? 0) + 1);
      docs.push({ s: { id: '', noteId: n.id, noteTitle: n.title || 'Untitled', private: n.private, text, pos }, terms, len: toks.length, title });
    });
  }
  const avgLen = docs.length ? docs.reduce((s, d) => s + d.len, 0) / docs.length : 1;
  return { docs, df, avgLen };
}

/** Top sentences for a question, with citation ids S1, S2, … in rank order. */
export function search(index: Index, query: string, k = 8): Hit[] {
  const q = [...new Set(contentWords(query).map(stem))];
  if (!q.length || !index.docs.length) return [];
  const N = index.docs.length;
  const base = index.docs.map((d) => {
    let score = 0;
    for (const t of q) {
      const f = d.terms.get(t);
      if (!f) continue;
      const n = index.df.get(t) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.len) / index.avgLen)));
    }
    // A note whose title matches the question is a better source.
    const titleHits = q.filter((t) => d.title.has(t)).length;
    if (score > 0 && titleHits) score *= 1 + 0.15 * titleHits;
    return score;
  });
  // Neighbouring sentences share context: add 30% of the best neighbour's score.
  const scored = index.docs.map((d, i) => {
    const prev = i > 0 && index.docs[i - 1].s.noteId === d.s.noteId ? base[i - 1] : 0;
    const next = i + 1 < index.docs.length && index.docs[i + 1].s.noteId === d.s.noteId ? base[i + 1] : 0;
    return { d, score: base[i] > 0 ? base[i] + 0.3 * Math.max(prev, next) : 0 };
  });
  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((x, i) => ({ ...x.d.s, id: `S${i + 1}`, score: Math.round(x.score * 1000) / 1000 }));
}

/** Is the best hit strong enough to try answering? (otherwise: "Not in your notes".) */
export function enoughEvidence(hits: Hit[], query: string): boolean {
  if (!hits.length) return false;
  const q = new Set(contentWords(query).map(stem));
  const covered = new Set<string>();
  for (const h of hits.slice(0, 4)) for (const t of contentWords(h.text).map(stem)) if (q.has(t)) covered.add(t);
  // At least half of the question's content words (minimum one) appear in the top sentences.
  return covered.size >= Math.max(1, Math.ceil(q.size / 2));
}

/** The text the model sees: numbered sentences with their note names. */
export function contextText(hits: Hit[]): string {
  return hits.map((h) => `[${h.id}] (${h.noteTitle}) ${h.text}`).join('\n');
}
