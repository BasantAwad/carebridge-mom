// The build stamp, in one place: the diagnostics screen shows it, and it is logged once on start so a phone can be
// identified from the console without a developer guessing at caches (docs/DECISIONS.md ADR-013).
import { BUILD } from './build-info.js';

export const buildCommit = () => BUILD.commit || '—';
export const isDevBuild = () => !BUILD.commit || BUILD.commit === 'dev';

/** The build time as she would read it, or a dash for a local run that was never deployed. */
export function buildDate() {
  if (!BUILD.built_at) return '—';
  const d = new Date(BUILD.built_at);
  return Number.isFinite(d.getTime())
    // numeric month: a compact stamp fits the diagnostics cell without wrapping onto three lines
    ? d.toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : String(BUILD.built_at);
}

// Once per page load, at import time: app.js imports the diagnostics screen when it starts, so this module is always
// evaluated before the first screen is drawn. One line, no repeated chatter. Guarded on `window` so the test runner
// (Node, no browser) stays quiet.
if (typeof window !== 'undefined') {
  console.info(`[carebridge] build ${buildCommit()}${BUILD.built_at ? ' ' + BUILD.built_at : ' (local)'}`);
}
