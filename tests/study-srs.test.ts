import { describe, expect, it } from 'vitest';
import { addCards, addDays, ankiCsv, day, dueCards, newCard, review } from '../src/study/srs';
import { cardsFromSheet } from '../src/study/ui/cards-view';
import { emptySheet } from '../src/study/sheet';

const today = '2026-12-01';

describe('spaced repetition', () => {
  it('does calendar maths across months and years', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(day(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('moves cards through the Leitner boxes', () => {
    let c = newCard('n1', 'OS', 'FCFS', 'First come, first served', today);
    expect(c).toMatchObject({ box: 1, due: today });
    c = review(c, 'good', today);
    expect(c).toMatchObject({ box: 2, due: '2026-12-03', reviews: 1 });
    c = review(c, 'easy', '2026-12-03');
    expect(c).toMatchObject({ box: 4, due: '2026-12-11' });
    c = review(c, 'hard', '2026-12-11');
    expect(c).toMatchObject({ box: 4, due: '2026-12-12' });
    c = review(c, 'again', '2026-12-12');
    expect(c).toMatchObject({ box: 1, due: '2026-12-12', lapses: 1 });
    for (let i = 0; i < 6; i++) c = review(c, 'easy', today);
    expect(c.box).toBe(5);
    expect(c.due).toBe(addDays(today, 16));
  });

  it('counts cards due today, per note and overall, weakest first', () => {
    const a = { ...newCard('n1', 'OS', 'A', 'a', today), box: 3 };
    const b = newCard('n1', 'OS', 'B', 'b', today);
    const c = { ...newCard('n2', 'Bio', 'C', 'c', today), due: '2026-12-05' };
    expect(dueCards([a, b, c], today).map((x) => x.front)).toEqual(['B', 'A']);
    expect(dueCards([a, b, c], today, 'n2')).toEqual([]);
    expect(dueCards([a, b, c], '2026-12-05', 'n2')).toHaveLength(1);
  });

  it('never adds the same card twice', () => {
    const one = newCard('n1', 'OS', 'Aging', 'Fixes starvation', today);
    const r = addCards([one], [newCard('n1', 'OS', 'Aging', 'changed text', today), newCard('n1', 'OS', 'SJF', 'Shortest job first', today)]);
    expect(r.added).toBe(1);
    expect(r.deck.map((c) => c.front)).toEqual(['Aging', 'SJF']);
  });
});

describe('cards from a study sheet and Anki export', () => {
  it('turns checked sheet items into cards', () => {
    const sheet = { ...emptySheet('OS'), concepts: [{ term: 'Aging', explain: 'Raises priority over time.' }], definitions: [{ term: 'Quantum', meaning: 'Time slice.' }],
      formulas: [{ formula: 'W = T - B', meaning: 'Waiting time.' }, { formula: 'x = 1', meaning: '' }], processes: [{ name: 'Handshake', steps: ['SYN', 'SYN-ACK', 'ACK'] }] };
    expect(cardsFromSheet(sheet)).toEqual([
      { front: 'Aging', back: 'Raises priority over time.' },
      { front: 'Define: Quantum', back: 'Time slice.' },
      { front: 'W = T - B', back: 'Waiting time.' },
      { front: 'Steps: Handshake', back: '1. SYN 2. SYN-ACK 3. ACK' },
    ]);
  });

  it('writes Anki-compatible CSV with escaping', () => {
    const csv = ankiCsv([newCard('n1', 'OS Lecture 7', 'Say "hi", please', 'line one\nline two', today), newCard('n2', 'லோகம்', 'ஒளி', 'சூரிய ஒளி', today)]);
    const lines = csv.trim().split('\n');
    expect(lines.slice(0, 4)).toEqual(['#separator:Comma', '#html:false', '#columns:Front,Back,Tags', '#tags column:3']);
    expect(lines[4]).toBe('"Say ""hi"", please","line one line two","tandem_notes os_lecture_7"');
    expect(lines[5]).toBe('"ஒளி","சூரிய ஒளி","tandem_notes லோகம்"');
  });
});
