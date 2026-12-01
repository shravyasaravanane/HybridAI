/**
 * Practice problems for maths, science and CS notes. New numbers are the
 * point of practice, so the faithfulness rule here is different: the METHOD
 * must come from the note ("based_on" must be a real quote), and simple
 * arithmetic in the steps is re-checked locally. Pure and unit-tested.
 */
import { quoteInSource, type SourceIndex } from './faithful';
import { plain } from './text';

export interface Problem {
  problem: string;
  steps: string[];
  answer: string;
  basedOn: string;
  /** Arithmetic in the steps that does not add up (shown as a warning). */
  mathIssues: string[];
}

/** Does this note look quantitative (formulas, equations, numbers with operators)? */
export function isQuantitative(text: string): boolean {
  const formulas = (text.match(/[A-Za-z0-9)\]]\s*[=<>≤≥]\s*[A-Za-z0-9(]/g) ?? []).length;
  const ops = (text.match(/\d\s*[-+*/×÷^]\s*\d/g) ?? []).length;
  const words = (text.match(/\b(?:formula|equation|derivative|integral|calculate|solve|algorithm|complexity|probability|velocity|force|molar|mean|variance|waiting time|burst)\b/gi) ?? []).length;
  return formulas + ops >= 2 || words >= 3;
}

/**
 * Finds simple claims like "3 + 4 = 7", "24 * 3 = 72" or "(0 + 24 + 27) / 3 = 17"
 * and returns the ones that are wrong.
 */
export function checkArithmetic(text: string): string[] {
  const bad: string[] = [];
  // Spaces and tabs only (never across lines); "x" is a variable, not a times sign.
  const re = /((?:\(?[ \t]*-?\d+(?:\.\d+)?[ \t]*\)?[ \t]*[-+*/×÷][ \t]*)+\(?[ \t]*-?\d+(?:\.\d+)?[ \t]*\)?)[ \t]*=[ \t]*(-?\d+(?:\.\d+)?)(?![\d.]*[ \t]*[-+*/×÷])/g;
  for (const m of text.matchAll(re)) {
    const expr = m[1].replace(/×/g, '*').replace(/÷/g, '/');
    if (!/^[\d\s+\-*/().]+$/.test(expr)) continue;
    const value = evalArithmetic(expr);
    if (value === null) continue;
    const claimed = Number(m[2]);
    if (!Number.isFinite(value)) continue;
    // Allow rounding to the precision the model wrote.
    const decimals = (m[2].split('.')[1] ?? '').length;
    const tol = decimals ? 0.5 * 10 ** -decimals + 1e-9 : 0.5;
    if (Math.abs(value - claimed) > tol) bad.push(`${m[1].trim()} = ${m[2]} (it is ${Math.round(value * 1000) / 1000})`);
  }
  return bad;
}

/** Evaluates + - * / and parentheses (no eval). Returns null for anything else. */
export function evalArithmetic(expr: string): number | null {
  const toks = expr.match(/\d+(?:\.\d+)?|[-+*/()]/g);
  if (!toks || toks.join('') !== expr.replace(/\s+/g, '')) return null;
  let i = 0;
  const peek = () => toks[i];
  const factor = (): number => {
    const t = toks[i++];
    if (t === '-') return -factor();
    if (t === '(') {
      const v = sum();
      if (toks[i++] !== ')') throw new Error('paren');
      return v;
    }
    const n = Number(t);
    if (!Number.isFinite(n)) throw new Error('num');
    return n;
  };
  const product = (): number => {
    let v = factor();
    while (peek() === '*' || peek() === '/') v = toks[i++] === '*' ? v * factor() : v / factor();
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (peek() === '+' || peek() === '-') v = toks[i++] === '+' ? v + product() : v - product();
    return v;
  };
  try {
    const v = sum();
    return i === toks.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export function normalizeProblems(raw: unknown, idx: SourceIndex): { problems: Problem[]; rejected: string[] } {
  const list = Array.isArray((raw as { problems?: unknown })?.problems) ? (raw as { problems: unknown[] }).problems : [];
  const problems: Problem[] = [];
  const rejected: string[] = [];
  for (const x of list) {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const s = (v: unknown, n = 500) => (typeof v === 'string' ? plain(v).slice(0, n) : '');
    const problem = s(o.problem);
    const steps = (Array.isArray(o.steps) ? o.steps : []).map((v) => s(v, 300)).filter(Boolean).slice(0, 8);
    const answer = s(o.answer, 200);
    if (!problem || steps.length < 2 || !answer) { rejected.push(`${problem || '(empty)'}: incomplete`); continue; }
    const basedOn = quoteInSource(s(o.based_on), idx);
    if (!basedOn) { rejected.push(`${problem}: its method is not quoted from the note`); continue; }
    problems.push({ problem, steps, answer, basedOn, mathIssues: checkArithmetic([...steps, answer].join('\n')) });
  }
  return { problems, rejected };
}
