// Which build is this phone running? Written at deploy time by .github/workflows/pages.yml, from the commit the
// workflow is building. The committed copy says "dev", so a local run is honest and the file always exists — the
// service worker precaches every module, and a missing one would break the offline shell.
// It is a module rather than a fetched JSON on purpose: the stamp has to be the build the page is *running*, so a
// stale phone shows its own old hash instead of whatever the newest deploy put in a cache.
export const BUILD = { commit: 'dev', built_at: null };
