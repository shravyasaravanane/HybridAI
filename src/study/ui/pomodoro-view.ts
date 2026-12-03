/** Pomodoro section (More tab): focus timer and study-streak badges, this browser only. */
import { h } from '../../ui/dom';
import { recordActivity } from '../activity';
import { finish, format, newTimer, pause, pomoBadges, remaining, reset, start, DURATION_MIN, type PomoLog, type PomoMode, type PomoTimer } from '../pomodoro';
import { loadLocal, saveLocal } from '../store';
import { localDay } from '../../data/streaks';
import { renderFocusExtras } from './tier3-views';
import type { StudyCtx } from './shell';

const TIMER_KEY = 'pomo.timer.v1';
const LOG_KEY = 'pomo.log.v1';
const LABEL: Record<PomoMode, string> = { focus: 'Focus', short: 'Short break', long: 'Long break' };

let timer: PomoTimer = loadLocal<PomoTimer>(TIMER_KEY, newTimer(), (v) => Boolean(v && typeof v === 'object' && 'mode' in (v as object)));
let tick: number | undefined;
let ctxRef: StudyCtx | null = null;

const loadLog = () => loadLocal<PomoLog>(LOG_KEY, { sessions: [] }, (v) => Array.isArray((v as PomoLog)?.sessions));

function persist(): void {
  saveLocal(TIMER_KEY, timer);
}

function ensureTicking(): void {
  if (timer.endsAt === null) {
    clearInterval(tick);
    tick = undefined;
    return;
  }
  if (tick !== undefined) return;
  tick = window.setInterval(() => {
    const left = remaining(timer, Date.now());
    const el = document.querySelector('.pomo-time');
    if (el) el.textContent = format(left);
    const ring = document.querySelector<HTMLElement>('.pomo-ring');
    if (ring) ring.style.setProperty('--p', String(1 - left / (DURATION_MIN[timer.mode] * 60_000)));
    if (left <= 0) {
      const wasFocus = timer.mode === 'focus';
      const r = finish(timer, loadLog(), Date.now(), true);
      timer = r.timer;
      saveLocal(LOG_KEY, r.log);
      if (wasFocus) recordActivity('focus', ctxRef?.note()?.id);
      persist();
      ensureTicking();
      ctxRef?.toast(wasFocus ? 'Focus session done. Take a break.' : 'Break over. Ready for the next focus session?');
      ctxRef?.rerender();
    }
  }, 500);
}

export function renderPomodoroSection(ctx: StudyCtx): HTMLElement {
  ctxRef = ctx;
  ensureTicking();
  const now = Date.now();
  const left = remaining(timer, now);
  const log = loadLog();
  const today = new Date();
  const todayCount = log.sessions.filter((d) => d === localDay(today)).length;
  const running = timer.endsAt !== null;
  const act = (fn: () => void) => () => { fn(); persist(); ensureTicking(); ctx.rerender(); };

  const ring = h('div', { class: `pomo-ring pomo-${timer.mode}` },
    h('div', { class: 'pomo-face' },
      h('span', { class: 'pomo-mode' }, LABEL[timer.mode]),
      h('span', { class: 'pomo-time', role: 'timer', 'aria-live': 'off' }, format(left)),
      h('span', { class: 'small muted' }, `${todayCount} session${todayCount === 1 ? '' : 's'} today`)));
  // Custom properties need setProperty (style objects ignore "--p").
  ring.style.setProperty('--p', String(1 - left / (DURATION_MIN[timer.mode] * 60_000)));

  return h('div', { class: 'pomo' },
    ring,
    h('div', { class: 'row gap-s wrap pomo-buttons' },
      running
        ? h('button', { class: 'btn btn-primary', onclick: act(() => { timer = pause(timer, Date.now()); }) }, 'Pause')
        : h('button', { class: 'btn btn-primary', onclick: act(() => { timer = start(timer, Date.now()); }) }, left < DURATION_MIN[timer.mode] * 60_000 ? 'Resume' : 'Start'),
      h('button', { class: 'btn', onclick: act(() => { timer = reset(timer); }) }, 'Reset'),
      h('button', { class: 'btn btn-ghost', onclick: act(() => { const r = finish(timer, loadLog(), Date.now(), false); timer = r.timer; }) }, timer.mode === 'focus' ? 'Skip to break' : 'Skip break')),
    h('p', { class: 'small muted' }, '25 minutes of focus, 5-minute breaks, a longer break after 4 sessions. Skipped sessions do not count.'),
    h('div', { class: 'badge-list' }, ...pomoBadges(log, today).map((b) => h('div', { class: `badge-card ${b.earned ? 'is-earned' : ''}` },
      h('span', { class: `sticker ${b.earned ? 'sticker-lime' : 'sticker-locked'}` }, b.earned ? b.title : `🔒 ${b.title}`),
      h('span', { class: 'small' }, b.hint),
      h('span', { class: 'small muted' }, b.progress)))),
    h('p', { class: 'small muted' }, 'Study streaks are stored in this browser only.'),
    renderFocusExtras(ctx));
}
