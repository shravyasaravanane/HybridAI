import { describe, expect, it } from 'vitest';
import { InferenceMode } from 'firebase/ai';
import { indexSource } from '../src/study/faithful';
import { anyOverlap, layoutDiagram, MAX_NODES, normalizeDiagram, outline, suggestDiagram, wrap, type Diagram } from '../src/study/diagram';
import { BIO_CELL_CYCLE, CS_SCHEDULING, ECON_SUPPLY_DEMAND, HISTORY_TIMELINE, MATHS_DERIVATION } from '../src/study/fixtures';
import { HybridEngine } from '../src/ai/engine';
import { route } from '../src/ai/router';
import type { AppConfig } from '../src/firebase';
import { StudyAI } from '../src/study/runner';
import { DIAGRAM_SCHEMA, STRICT_RULE } from '../src/study/prompts';
import { fakeStudent, type Call } from './helpers/fakeStudent';

const econ = indexSource(ECON_SUPPLY_DEMAND.body);
const bio = indexSource(BIO_CELL_CYCLE.body);
const hist = indexSource(HISTORY_TIMELINE.body);
const cs = indexSource(CS_SCHEDULING.body);

const PIE = {
  title: 'Monthly spending',
  nodes: [
    { id: 'h', label: 'Housing', value: 40, source: 'Household budget survey from the tutorial (share of monthly spending): housing 40%, food 25%, transport 15%, entertainment 10%, savings 10%.' },
    { id: 'f', label: 'Food', value: 25, source: 'housing 40%, food 25%, transport 15%' },
    { id: 't', label: 'Transport', value: 15 },
    { id: 'x', label: 'Gym', value: 33 },
  ],
};

const MIND = {
  title: 'Cell cycle',
  nodes: [
    { id: 'root', label: 'Cell cycle', parent: '' },
    { id: 'i', label: 'Interphase', parent: 'root' },
    { id: 'm', label: 'Mitosis', parent: 'root' },
    { id: 'c', label: 'Checkpoints', parent: 'root' },
    { id: 'g1', label: 'G1', parent: 'i' }, { id: 's', label: 'S phase', parent: 'i' }, { id: 'g2', label: 'G2', parent: 'i' },
    { id: 'p', label: 'Prophase', parent: 'm' }, { id: 'me', label: 'Metaphase', parent: 'm' }, { id: 'a', label: 'Anaphase', parent: 'm' }, { id: 't', label: 'Telophase', parent: 'm' },
    { id: 'k1', label: 'G1 checkpoint', parent: 'c' }, { id: 'k2', label: 'G2 checkpoint', parent: 'c' }, { id: 'k3', label: 'Spindle checkpoint', parent: 'c' },
    { id: 'p53', label: 'p53 stops cycle at G1', parent: 'k1' },
  ],
};

describe('diagram suggestion', () => {
  it('suggests the type that fits each note', () => {
    expect(suggestDiagram(ECON_SUPPLY_DEMAND.body)).toBe('pie');
    expect(suggestDiagram(HISTORY_TIMELINE.body)).toBe('timeline');
    expect(suggestDiagram(BIO_CELL_CYCLE.body)).toBe('flow');
    expect(suggestDiagram('TCP vs UDP: one is reliable.')).toBe('table');
    expect(suggestDiagram('Plants grow in light.')).toBe('mindmap');
  });
});

describe('diagram validation', () => {
  it('pie: only numbers from the note, each with a source sentence', () => {
    const c = normalizeDiagram('pie', PIE, econ);
    expect(c.diagram?.nodes.map((n) => n.label)).toEqual(['Housing', 'Food', 'Transport']);
    expect(c.flagged.join()).toMatch(/Gym/);
    expect(c.diagram!.nodes.every((n) => n.source && econ.text.includes(n.source.toLowerCase().slice(0, 20)))).toBe(true);
    expect(normalizeDiagram('pie', { title: 'x', nodes: [{ id: 'a', label: 'A', value: 99 }] }, econ).diagram).toBeNull();
  });

  it('mind map: one central topic, parents exist, depth and size limits', () => {
    const c = normalizeDiagram('mindmap', MIND, bio);
    expect(c.diagram?.nodes).toHaveLength(15);
    expect(c.diagram!.nodes.filter((n) => !n.parent)).toHaveLength(1);
    const many = { title: 'x', nodes: [{ id: 'r', label: 'Cell cycle', parent: '' }, ...Array.from({ length: 40 }, (_, i) => ({ id: `n${i}`, label: 'Mitosis', parent: 'r' }))] };
    const big = normalizeDiagram('mindmap', many, bio);
    expect(big.diagram!.nodes.length).toBeLessThanOrEqual(MAX_NODES);
    expect(big.problems.join()).toMatch(/too many/);
    const deep = { title: 'x', nodes: ['Cell cycle', 'Interphase', 'G1', 'S phase', 'G2', 'Mitosis', 'Prophase'].map((label, i) => ({ id: `d${i}`, label, parent: i ? `d${i - 1}` : '' })) };
    const dc = normalizeDiagram('mindmap', deep, bio);
    expect(dc.diagram!.nodes).toHaveLength(5);
    expect(dc.problems.join()).toMatch(/deeper than 4/);
    const loop = { title: 'x', nodes: [{ id: 'a', label: 'G1', parent: 'b' }, { id: 'b', label: 'G2', parent: 'a' }, { id: 'c', label: 'Mitosis', parent: 'a' }] };
    expect(normalizeDiagram('mindmap', loop, bio).diagram).toBeNull();
  });

  it('timeline keeps note dates and drops invented ones', () => {
    const c = normalizeDiagram('timeline', { title: 'T', nodes: [
      { id: 'a', label: 'Indian Rebellion begins', when: '1857' }, { id: 'b', label: 'Congress founded', when: '1885' }, { id: 'c', label: 'Salt March', when: '1931' },
    ] }, hist);
    expect(c.diagram?.nodes.map((n) => n.when)).toEqual(['1857', '1885']);
    expect(c.diagram?.links).toEqual([{ from: 'a', to: 'b' }]);
    expect(c.flagged.join()).toMatch(/1931/);
  });

  it('table and concept map need real structure', () => {
    const t = normalizeDiagram('table', { title: 'FCFS vs SJF', columns: ['FCFS', 'SJF'], rows: [{ label: 'Waiting time', cells: ['Convoy effect', 'Minimum average'] }, { label: 'Year', cells: ['1960', ''] }] }, cs);
    expect(t.diagram?.rows[0].cells).toEqual(['Convoy effect', 'Minimum average']);
    expect(t.diagram?.rows[1].cells[0]).toBe('—');
    expect(normalizeDiagram('table', { title: 'x', columns: ['A'], rows: [] }, cs).diagram).toBeNull();
    const cm = normalizeDiagram('concept', { title: 'c', nodes: [{ id: 'a', label: 'Aging' }, { id: 'b', label: 'Starvation' }, { id: 'c', label: 'Priority scheduling' }], links: [{ from: 'a', to: 'b', label: 'fixes' }, { from: 'c', to: 'Starvation', label: 'can cause' }, { from: 'a', to: 'zzz' }] }, cs);
    expect(cm.diagram?.links).toEqual([{ from: 'a', to: 'b', label: 'fixes' }, { from: 'c', to: 'b', label: 'can cause' }]);
    expect(normalizeDiagram('concept', { title: 'c', nodes: [{ id: 'a', label: 'Aging' }, { id: 'b', label: 'FCFS' }, { id: 'c', label: 'SJF' }] }, cs).diagram).toBeNull();
  });
});

describe('diagram layout', () => {
  const node = (i: number, label: string, parent?: string) => ({ id: `n${i}`, label, parent });
  const labels = ['Round Robin time quantum', 'Convoy effect', 'Shortest job first', 'Aging', 'Starvation', 'Context switch overhead', 'Burst estimate', 'Waiting time', 'Throughput', 'Response time', 'Priority scheduling', 'Multilevel queue'];

  it('never overlaps nodes, for every type and at the 25-node limit', () => {
    const mind: Diagram = { kind: 'mindmap', title: 'm', links: [], columns: [], rows: [], nodes: [node(0, 'CPU scheduling'),
      ...Array.from({ length: 6 }, (_, i) => node(i + 1, labels[i], 'n0')),
      ...Array.from({ length: 18 }, (_, i) => node(i + 7, labels[(i + 3) % labels.length], `n${(i % 6) + 1}`))] };
    const flat = (kind: Diagram['kind'], n: number): Diagram => ({ kind, title: 't', columns: [], rows: [], nodes: Array.from({ length: n }, (_, i) => ({ ...node(i, labels[i % labels.length]), when: `${1850 + i * 10}` })),
      links: Array.from({ length: n - 1 }, (_, i) => ({ from: `n${i}`, to: `n${i + 1}`, label: 'leads to' })) });
    for (const d of [mind, flat('flow', 12), flat('timeline', 15), flat('concept', 12)]) {
      const lay = layoutDiagram(d);
      expect(lay.boxes).toHaveLength(d.nodes.length);
      expect(anyOverlap(lay.boxes)).toBe(false);
      for (const b of lay.boxes) {
        expect(b.x - b.w / 2).toBeGreaterThanOrEqual(0);
        expect(b.y - b.h / 2).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w / 2).toBeLessThanOrEqual(lay.width);
        expect(b.y + b.h / 2).toBeLessThanOrEqual(lay.height);
      }
    }
  });

  it('pie slices add up to a full circle; the outline is a text alternative', () => {
    const d = normalizeDiagram('pie', PIE, econ).diagram!;
    const lay = layoutDiagram(d);
    const sweep = lay.slices!.reduce((s, x) => s + (x.end - x.start), 0);
    expect(sweep).toBeCloseTo(Math.PI * 2, 6);
    expect(lay.slices!.map((s) => s.percent)).toEqual([50, 31.3, 18.8]);
    expect(outline(d)[1]).toBe('Housing: 40 (50%)');
    const m = normalizeDiagram('mindmap', MIND, bio).diagram!;
    expect(outline(m).slice(0, 3)).toEqual(['Cell cycle', '  Interphase', '    G1']);
  });

  it('wraps long labels to at most 3 lines', () => {
    expect(wrap('Derivative of x squared from first principles explained slowly', 16).length).toBeLessThanOrEqual(3);
  });
});

describe('diagram through the real engine and router', () => {
  const config: AppConfig = { cloudModel: 'c', onDeviceMaxChars: 6000, privacyShieldEnabled: true, shieldMaxChunks: 4, defaultRouting: 'auto', announcement: '', cloudEnabled: true, promptTemplates: {} };
  const make = (calls: Call[], handler: Parameters<typeof fakeStudent>[0]['handler']) => {
    const engine = new HybridEngine(null, () => config, fakeStudent({ nano: true, handler, calls }));
    return new StudyAI({
      run: (o) => engine.run(o),
      decide: (chars, privateNote) => route({ routing: 'auto', online: true, device: 'available', chars, maxOnDeviceChars: 6000, privateNote, privacyShieldEnabled: true, cloudEnabled: true }),
      context: (chars) => ({ deviceReady: true, online: true, cloudEnabled: true, fitsOnDevice: chars <= 6000, privacyShieldEnabled: true }),
      budget: () => 6000,
    });
  };
  const note = (f: { id: string; title: string; body: string }, priv = false) => ({ ...f, private: priv });

  it('device-only note: the pie chart is drawn from on-device JSON only', async () => {
    const calls: Call[] = [];
    const ai = make(calls, (schema) => (schema === DIAGRAM_SCHEMA ? PIE : { entities: [] }));
    const run = await ai.diagram(note(ECON_SUPPLY_DEMAND, true), 'pie');
    expect(run.data.nodes).toHaveLength(3);
    expect(calls.every((c) => c.mode === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
  });

  it('invalid JSON: one stricter retry, then a friendly message', async () => {
    const calls: Call[] = [];
    const ai = make(calls, (schema) => (schema === DIAGRAM_SCHEMA ? { title: 'x', nodes: [{ id: 'a', label: 'Only one' }] } : { entities: [] }));
    await expect(ai.diagram(note(MATHS_DERIVATION, true), 'flow')).rejects.toThrow(/Could not draw a valid diagram/);
    expect(calls.filter((c) => c.prompt.includes(STRICT_RULE))).toHaveLength(1);
  });
});
