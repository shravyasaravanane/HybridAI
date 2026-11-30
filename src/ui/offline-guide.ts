/** In-app Offline guide (opened from the Online/Offline pill, the help panel and the command palette). */
import type { DeviceStatus } from '../ai/router';
import { describeDevice } from '../ai/device';
import { h } from './dom';
import { helpFooter } from './onboarding';
import { AIRPLANE_STEPS, DEMO_STEPS, NOT_OFFLINE, offlineStatus, REQUIREMENTS, WORKS_OFFLINE, type Connection, type GuideStep } from './offline';

export interface OfflineGuideProps {
  connection: Connection;
  device: DeviceStatus;
  downloading: boolean;
  onToggleDemo: () => void;
  onDownload: () => void;
  onClose: () => void;
}

const steps = (title: string, list: GuideStep[]) =>
  h('section', { class: 'og-steps' },
    h('h3', {}, title),
    h('ol', {}, ...list.map((s) => h('li', {}, h('strong', {}, s.title), h('span', {}, s.body)))));

export function renderOfflineGuide(p: OfflineGuideProps): HTMLElement {
  const st = offlineStatus(p.connection, p.device);
  const connLabel = p.connection === 'online' ? 'Online' : p.connection === 'simulated' ? 'Offline demo (simulated)' : 'Offline';
  const dialog = h('div', { class: 'ob og', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'og-title' },
    h('div', { class: 'og-head' },
      h('div', {},
        h('span', { class: 'sticker sticker-lime' }, 'Works offline'),
        h('h2', { id: 'og-title' }, 'Offline guide'),
        h('p', { class: 'muted' }, 'Two ways to try it: a safe in-app simulation, or real airplane mode.')),
      h('button', { class: 'btn btn-ghost', 'aria-label': 'Close offline guide', onclick: p.onClose }, '✕')),

    h('div', { class: `og-status og-${st.level}`, role: 'status', 'aria-live': 'polite' },
      h('div', { class: 'og-live' },
        h('span', { class: `pill ${p.connection === 'online' ? 'pill-ok' : 'pill-off'}` },
          h('span', { class: `dot ${p.connection === 'online' ? 'dot-online' : 'dot-offline'}` }), `Connection: ${connLabel}`),
        h('span', { class: `pill ${p.device === 'available' ? 'pill-ok' : 'pill-warn'}` },
          h('span', { class: 'dot dot-device' }), `Gemini Nano: ${p.device === 'available' ? 'ready' : p.device === 'unavailable' ? 'not available here' : p.device === 'unknown' ? 'checking…' : 'not downloaded'}`)),
      h('strong', {}, st.headline),
      h('p', {}, st.detail),
      h('div', { class: 'row gap-s wrap' },
        st.action === 'download' && !p.downloading && h('button', { class: 'btn btn-small', onclick: p.onDownload }, 'Get Gemini Nano'),
        p.downloading && h('span', { class: 'small muted' }, describeDevice('downloading')),
        p.connection !== 'offline' && h('button', { class: 'btn btn-small btn-primary', onclick: p.onToggleDemo },
          p.connection === 'simulated' ? 'End offline demo' : 'Start offline demo (simulated)'))),

    h('div', { class: 'og-grid' },
      steps('Try it: offline demo (simulation)', DEMO_STEPS),
      steps('Try it: real airplane mode', AIRPLANE_STEPS)),

    h('div', { class: 'og-grid' },
      h('section', { class: 'og-list og-works' }, h('h3', {}, 'Works offline'), h('ul', {}, ...WORKS_OFFLINE.map((t) => h('li', {}, t)))),
      h('section', { class: 'og-list og-not' }, h('h3', {}, 'Needs a connection'), h('ul', {}, ...NOT_OFFLINE.map((t) => h('li', {}, t))))),

    h('section', { class: 'og-req' }, h('h3', {}, 'Requirements for offline AI'), h('ul', {}, ...REQUIREMENTS.map((t) => h('li', {}, t)))),
    helpFooter(),
  );
  const backdrop = h('div', { class: 'ob-backdrop' }, dialog);
  backdrop.addEventListener('keydown', (e) => { if (e.key === 'Escape') p.onClose(); });
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) p.onClose(); });
  return backdrop;
}
