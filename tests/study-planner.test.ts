import { describe, expect, it } from 'vitest';
import { buildPlan, extractItems, findDate, fold, planToIcs } from '../src/study/planner';

const today = '2026-12-01';

describe('dates and to-dos from notes', () => {
  it('reads common date formats and rolls a yearless date forward', () => {
    expect(findDate('Midterm on 2026-12-14 in hall B', today)).toBe('2026-12-14');
    expect(findDate('Final exam 14 Dec 2026', today)).toBe('2026-12-14');
    expect(findDate('quiz on Dec 9th', today)).toBe('2026-12-09');
    expect(findDate('Lab report due 3 March', today)).toBe('2027-03-03');
    expect(findDate('Essay due 15 November', today)).toBe('2027-11-15');
    expect(findDate('No date here, just 24 hours of work', today)).toBeUndefined();
    expect(findDate('31 February 2027', today)).toBeUndefined();
  });

  it('finds to-dos and dated lines but ignores past dates and history years', () => {
    const notes = [{ id: 'n1', title: 'OS', body: 'TODO: redo problem set 4 before Thursday\n- Midterm on 14 Dec covers scheduling\n- Ask the TA about SJF\n1947: India becomes independent on 15 August\nRead chapter 5' }];
    const items = extractItems(notes, today);
    expect(items.map((i) => [i.kind, i.date ?? null])).toEqual([
      ['todo', null], ['exam', '2026-12-14'], ['todo', null], ['date', '2027-08-15'],
    ]);
  });
});

describe('revision plan', () => {
  const topics = [{ name: 'Round Robin', weight: 3 }, { name: 'SJF', weight: 1 }, { name: 'Aging', weight: 1 }];

  it('fills each day up to the chosen hours and ends with a full review', () => {
    const plan = buildPlan({ today, examDate: '2026-12-08', hoursPerDay: 2, topics, todos: [] });
    expect(plan.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07']);
    for (const d of plan) expect(d.items.reduce((s, x) => s + x.hours, 0)).toBeLessThanOrEqual(2);
    expect(plan.at(-1)!.items.map((x) => x.kind)).toEqual(['final']);
    // Every topic is learned once before any review.
    const flat = plan.flatMap((d) => d.items);
    expect(flat.filter((x) => x.kind === 'learn').map((x) => x.title).sort()).toEqual(['Aging', 'Round Robin', 'SJF']);
    const rr = flat.filter((x) => x.title === 'Round Robin').length;
    const sjf = flat.filter((x) => x.title === 'SJF').length;
    expect(rr).toBeGreaterThan(sjf);
  });

  it('puts dated to-dos on their day and handles a 1-day plan', () => {
    const plan = buildPlan({ today, examDate: '2026-12-04', hoursPerDay: 1, topics, todos: [{ noteId: 'n', noteTitle: 'OS', text: 'Submit lab', date: '2026-12-02', kind: 'todo' }] });
    expect(plan[1].items[0]).toEqual({ kind: 'todo', title: 'Submit lab', hours: 0 });
    expect(buildPlan({ today, examDate: '2026-12-02', hoursPerDay: 3, topics, todos: [] })).toHaveLength(1);
    expect(buildPlan({ today, examDate: today, hoursPerDay: 3, topics, todos: [] })).toEqual([]);
  });
});

describe('.ics export', () => {
  it('writes a valid calendar: all-day events, escaping, CRLF and folded lines', () => {
    const plan = buildPlan({ today, examDate: '2026-12-04', hoursPerDay: 1, topics: [{ name: 'Supply, demand; elasticity', weight: 1 }], todos: [] });
    const ics = planToIcs(plan, '2026-12-04', 'ECON 101', new Date(Date.UTC(2026, 11, 1, 9, 30)));
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261201');
    expect(ics).toContain('DTEND;VALUE=DATE:20261202');
    expect(ics).toContain('Supply\\, demand\\; elasticity');
    expect(ics).toContain('SUMMARY:Exam: ECON 101');
    expect(ics).toContain('DTSTAMP:20261201T093000Z');
    expect(ics.split('\r\n').every((l) => l.length <= 75)).toBe(true);
    expect((ics.match(/BEGIN:VEVENT/g) ?? []).length).toBe((ics.match(/END:VEVENT/g) ?? []).length);
    expect(fold('x'.repeat(160)).split('\r\n').map((l) => l.length)).toEqual([75, 75, 12]);
    // Tamil: 3 bytes per character; no line over 75 bytes and the text survives unfolding.
    const ta = 'SUMMARY:' + 'ஒளிச்சேர்க்கை '.repeat(8);
    const folded = fold(ta).split('\r\n');
    expect(folded.every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(folded.map((l, i) => (i ? l.slice(1) : l)).join('')).toBe(ta);
  });
});
