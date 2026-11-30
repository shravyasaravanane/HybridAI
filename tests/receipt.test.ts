import { describe, expect, it } from 'vitest';
import { buildReceipt, splitPlaceholders } from '../src/ui/receipt';
import { applyRedactions } from '../src/ai/privacy';

describe('privacy receipt', () => {
  it('on-device answer with no cloud attempt: nothing left', () => {
    const r = buildReceipt({ source: 'on_device', cloudPrompt: undefined, redaction: undefined });
    expect(r).toMatchObject({ left: false, charsSent: 0, redactions: [], segments: [], cloudTriedThenLocal: false });
  });

  it('cloud answer: exact text, character count and redactions', () => {
    const redaction = applyRedactions('Call Priya at a@b.example', [
      { text: 'Priya', type: 'PERSON', via: 'nano' },
      { text: 'a@b.example', type: 'EMAIL', via: 'pattern' },
    ]);
    const prompt = `Summarize: ${redaction.redacted}`;
    const r = buildReceipt({ source: 'in_cloud', cloudPrompt: prompt, redaction });
    expect(r.left).toBe(true);
    expect(r.charsSent).toBe(prompt.length);
    expect(r.redactions.map((x) => `${x.placeholder}=${x.original}`).sort()).toEqual(['[EMAIL_1]=a@b.example', '[PERSON_1]=Priya']);
    // The text that left never contains the originals.
    expect(r.segments.map((s) => s.text).join('')).toBe(prompt);
    expect(prompt).not.toContain('Priya');
  });

  it('flags a cloud attempt that was followed by an on-device answer', () => {
    const r = buildReceipt({ source: 'on_device', cloudPrompt: 'redacted text', redaction: undefined });
    expect(r.left).toBe(true);
    expect(r.cloudTriedThenLocal).toBe(true);
  });

  it('splits placeholders for highlighting', () => {
    expect(splitPlaceholders('Call [PERSON_1] at [PHONE_12].')).toEqual([
      { text: 'Call ', placeholder: false },
      { text: '[PERSON_1]', placeholder: true },
      { text: ' at ', placeholder: false },
      { text: '[PHONE_12]', placeholder: true },
      { text: '.', placeholder: false },
    ]);
    expect(splitPlaceholders('no placeholders')).toEqual([{ text: 'no placeholders', placeholder: false }]);
    expect(splitPlaceholders('[ID_1]')).toEqual([{ text: '[ID_1]', placeholder: true }]);
  });
});
