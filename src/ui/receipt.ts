/**
 * Privacy receipt: after each AI result, exactly what left the device.
 * buildReceipt() is pure (tested); renderReceipt() draws it.
 *
 * Source of truth is the engine's RunResult:
 *  - cloudPrompt: the redacted prompt of the last attempt that may have
 *    reached the cloud (undefined = nothing left the device)
 *  - redaction: what the Privacy Shield replaced, and with which placeholder
 */
import type { RunResult } from '../ai/engine';
import type { EntityType } from '../ai/privacy';
import { h } from './dom';

export interface ReceiptRedaction {
  placeholder: string;
  type: EntityType;
  /** The original value: shown only locally, it never left the device. */
  original: string;
  count: number;
}

export interface Receipt {
  left: boolean;
  /** Characters of prompt text that may have reached the cloud. */
  charsSent: number;
  redactions: ReceiptRedaction[];
  /** The text that left, split so placeholders can be highlighted. */
  segments: { text: string; placeholder: boolean }[];
  /** A cloud attempt happened but a later on-device attempt answered. */
  cloudTriedThenLocal: boolean;
}

const PLACEHOLDER = /\[[A-Z]+_\d+\]/g;

/** Splits text into plain and placeholder segments, e.g. "Call [PERSON_1]" -> ["Call ", "[PERSON_1]"]. */
export function splitPlaceholders(text: string): { text: string; placeholder: boolean }[] {
  const out: { text: string; placeholder: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ text: text.slice(last, i), placeholder: false });
    out.push({ text: m[0], placeholder: true });
    last = i + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), placeholder: false });
  return out;
}

export function buildReceipt(r: Pick<RunResult, 'source' | 'cloudPrompt' | 'redaction'>): Receipt {
  const sent = r.cloudPrompt;
  const left = sent !== undefined;
  const redactions: ReceiptRedaction[] = left
    ? (r.redaction?.entities ?? []).map((e) => ({ placeholder: e.placeholder, type: e.type, original: e.text, count: e.count }))
    : [];
  return {
    left,
    charsSent: left ? sent.length : 0,
    redactions,
    segments: left ? splitPlaceholders(sent) : [],
    cloudTriedThenLocal: left && r.source === 'on_device',
  };
}

export function renderReceipt(r: RunResult, opts: { cloudModel: string; styleRule: string; modeName: string }): HTMLElement {
  const rc = buildReceipt(r);
  const fmt = (n: number) => n.toLocaleString('en-US');
  const row = (label: string, value: string | Node) => h('div', { class: 'receipt-row' }, h('dt', {}, label), h('dd', {}, value));

  if (!rc.left) {
    return h('section', { class: 'receipt receipt-local', 'aria-label': 'Privacy receipt' },
      h('div', { class: 'receipt-head' }, h('span', { class: 'receipt-title' }, 'Privacy receipt'), h('span', { class: 'receipt-stamp' }, 'Nothing left this device')),
      h('dl', { class: 'receipt-rows' },
        row('Ran on', 'Gemini Nano, inside Chrome'),
        row('Inference mode', opts.modeName),
        row('Characters uploaded', '0')),
    );
  }

  const exact = h('pre', { class: 'prompt receipt-text' });
  for (const s of rc.segments) exact.append(s.placeholder ? h('mark', {}, s.text) : document.createTextNode(s.text));

  return h('section', { class: 'receipt receipt-cloud', 'aria-label': 'Privacy receipt' },
    h('div', { class: 'receipt-head' }, h('span', { class: 'receipt-title' }, 'Privacy receipt'), h('span', { class: 'receipt-stamp receipt-stamp-cloud' }, 'Sent to the cloud')),
    rc.cloudTriedThenLocal && h('p', { class: 'receipt-warn' }, 'A cloud attempt was made before Gemini Nano answered, so this redacted text may have reached the server.'),
    h('dl', { class: 'receipt-rows' },
      row('Sent to', `${opts.cloudModel} via Firebase AI Logic`),
      row('Inference mode', opts.modeName),
      row('Characters sent', fmt(rc.charsSent)),
      row('Items redacted', rc.redactions.length ? fmt(rc.redactions.reduce((s, x) => s + x.count, 0)) : 'none found')),
    rc.redactions.length > 0 && h('ul', { class: 'receipt-redactions', 'aria-label': 'Redacted items' },
      ...rc.redactions.map((x) => h('li', {},
        h('mark', {}, x.placeholder),
        h('span', { class: 'receipt-arrow', 'aria-hidden': 'true' }, '←'),
        h('span', { class: 'receipt-kept' }, x.original),
        h('span', { class: 'small muted' }, ` kept on this device${x.count > 1 ? ` · ${x.count}×` : ''}`)))),
    h('details', { class: 'sent' },
      h('summary', {}, 'Show the exact text that left'),
      exact,
      h('p', { class: 'small muted' }, `Also sent: the app's style rule ("${opts.styleRule}").`)),
  );
}
