import { describe, expect, it } from 'vitest';
import { buildGlossary, searchGlossary, termsInNote } from '../src/study/glossary';
import { emptySheet } from '../src/study/sheet';
import { BIO_CELL_CYCLE, CS_SCHEDULING, ECON_SUPPLY_DEMAND } from '../src/study/fixtures';

describe('glossary', () => {
  it('finds "Term: definition" and "X is a …" lines, skipping furniture', () => {
    const terms = termsInNote('TODO: redo problem set 4 before Thursday\nOsmosis: water moves from low to high solute concentration.\nMitochondria is the organelle that makes ATP for the cell.\nStep 1: f(x+h) = (x+h)^2 expanded fully\nSJF: x');
    expect(terms.map((t) => t.term)).toEqual(['Osmosis', 'Mitochondria']);
  });

  it('merges notes, prefers checked sheet definitions, lists every source note', () => {
    const notes = [
      { id: 'a', title: 'Bio', body: BIO_CELL_CYCLE.body, sheet: null },
      { id: 'b', title: 'Econ', body: ECON_SUPPLY_DEMAND.body, sheet: { ...emptySheet('Econ'), definitions: [{ term: 'Law of demand', meaning: 'When price rises, quantity demanded falls.' }] } },
      { id: 'c', title: 'Bio recap', body: 'Anaphase: sister chromatids are pulled to opposite poles of the cell.', sheet: null },
      { id: 'd', title: 'OS', body: CS_SCHEDULING.body, sheet: null },
    ];
    const g = buildGlossary(notes);
    const law = g.find((e) => e.term === 'Law of demand');
    expect(law).toMatchObject({ from: 'sheet', definition: 'When price rises, quantity demanded falls.' });
    expect(g.find((e) => e.term.startsWith('Anaphase'))?.notes.map((n) => n.title)).toEqual(['Bio', 'Bio recap']);
    expect(g.map((e) => e.term)).toEqual([...g.map((e) => e.term)].sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' })));
    expect(searchGlossary(g, 'chromatid').map((e) => e.term)[0]).toMatch(/Anaphase/);
    expect(searchGlossary(g, 'law of')[0].term).toBe('Law of demand');
    expect(searchGlossary(g, '').length).toBe(g.length);
  });
});
