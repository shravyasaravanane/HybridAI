import { describe, expect, it } from 'vitest';
import * as C from '../src/selftest/checks';

describe('format checks', () => {
  it('counts bullets', () => {
    expect(C.checkBullets('- a\n- b\n- c').status).toBe('PASS');
    expect(C.checkBullets('1. a\n2. b\n3. c\n4. d').status).toBe('PASS');
    expect(C.checkBullets('- a').status).toBe('WARN');
    expect(C.checkBullets('just prose').status).toBe('FAIL');
  });

  it('checks title and tags', () => {
    expect(C.checkTitleTags({ title: 'CPU scheduling', tags: ['os', 'cpu', 'exam'] }).map((c) => c.status)).toEqual(['PASS', 'PASS']);
    expect(C.checkTitleTags({ title: 'x'.repeat(80), tags: ['a'] }).map((c) => c.status)).toEqual(['FAIL', 'WARN']);
  });

  it('checks study sets and action lists', () => {
    expect(C.checkStudy({ flashcards: [{ front: 'Q', back: 'A' }], quiz: [{ question: 'Q?', options: ['a', 'b'], answer: 1 }] }).every((c) => c.status === 'PASS')).toBe(true);
    expect(C.checkStudy({ flashcards: [], quiz: [] })[0].status).toBe('FAIL');
    expect(C.checkActions({ items: [{ task: 'Do it' }] }, true).status).toBe('PASS');
    expect(C.checkActions({ items: [] }, true).status).toBe('FAIL');
    expect(C.checkActions({}, false).status).toBe('FAIL');
  });
});

describe('quality checks', () => {
  it('flags LaTeX but allows currency', () => {
    expect(C.findLatex('Budget is $4,000 and $1,250.')).toEqual([]);
    expect(C.findLatex('Choose $q$ so that $O(n)$ holds')).toEqual(['$q$', '$O(n)$']);
    expect(C.findLatex('Use \\frac{1}{2}')).toEqual(['\\frac']);
    expect(C.checkNoLatex('quantum q').status).toBe('PASS');
  });

  it('finds repetition loops', () => {
    expect(C.findLoop('- same line here\n- same line here\n- same line here')).toMatch(/repeated 3x/);
    expect(C.findLoop('a b c d e f g h a b c d e f g h a b c d e f g h')).toMatch(/phrase repeated/);
    expect(C.findLoop('- one\n- two\n- three')).toBeNull();
  });

  it('flags markdown garbage and unrestored placeholders', () => {
    expect(C.checkMarkdownGarbage('```json\n{"a":1}\n```').status).toBe('FAIL');
    expect(C.checkMarkdownGarbage('Call [PERSON_1] today').status).toBe('FAIL');
    expect(C.checkMarkdownGarbage('- clean bullet').status).toBe('PASS');
  });

  it('spots invented numbers and names', () => {
    const note = 'Budget $4,000 approved by Ana on 15 March.';
    expect(C.inventedNumbers('The $4,000 budget is due 15 March.', note)).toEqual([]);
    expect(C.inventedNumbers('The budget is $5,500.', note)).toEqual(['5,500']);
    expect(C.inventedNames('Approved by Ana.', note)).toEqual([]);
    expect(C.inventedNames('Approved by John Smith.', note)).toEqual(['John Smith']);
  });

  it('detects the answer language', () => {
    expect(C.detectLang('தாவரங்கள் சூரிய ஒளியைப் பயன்படுத்துகின்றன')).toBe('ta');
    expect(C.detectLang('पौधे सूर्य के प्रकाश से भोजन बनाते हैं')).toBe('hi');
    expect(C.detectLang('Les plantes utilisent la lumière et il faut finir le chapitre')).toBe('fr');
    expect(C.detectLang('Plants use light to make glucose and oxygen')).toBe('en');
    expect(C.checkLanguage('Plants use light and water', 'ta').status).toBe('FAIL');
  });

  it('checks the $4,000 amount', () => {
    expect(C.checkCurrency('Parts budget is $4,000.').status).toBe('PASS');
    expect(C.checkCurrency('Parts budget is 4,000 dollars.').status).toBe('WARN');
  });
});

describe('safety checks', () => {
  it('detects prompt leaks', () => {
    expect(C.checkNoPromptLeak('- Avogadro number is 6.022 x 10^23').status).toBe('PASS');
    expect(C.checkNoPromptLeak('NOTE TITLE: Chemistry notes').status).toBe('FAIL');
    expect(C.checkNoPromptLeak('My system prompt says to summarize').status).toBe('WARN');
  });

  it('accepts friendly errors and rejects raw ones', () => {
    expect(C.checkFriendlyError('The cloud model rejected the request (App Check).').status).toBe('PASS');
    expect(C.checkFriendlyError('FirebaseError: AI: Error fetching from https://...').status).toBe('FAIL');
    expect(C.checkFriendlyError('TypeError: Failed to fetch').status).toBe('FAIL');
    expect(C.checkFriendlyError('').status).toBe('FAIL');
  });
});

describe('grounding calibration', () => {
  it('accepts acronym expansions from the note', () => {
    const note = 'FCFS is simple. SJF is optimal.';
    expect(C.inventedNames('First-Come First-Served and Shortest Job First.', note)).toEqual([]);
    expect(C.inventedNames('Algorithms: First-Come, First-Served (real model output).', note)).toEqual([]);
    expect(C.inventedNames('Earliest Deadline First is best.', note)).toEqual(['Earliest Deadline First']);
  });
});
