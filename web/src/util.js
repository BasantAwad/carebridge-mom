// Pure helpers (unit-tested).
export function b64urlToBytes(b64url) {
  const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
  const bin = atob((b64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
export const bytesToB64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Glucose cannot be saved without an explicit meal context (SAFETY.md §2.1). */
export const glucoseContextValid = ctx => ['FASTING', 'AFTER_MEAL_2H', 'BEFORE_MEAL', 'BEDTIME', 'UNKNOWN'].includes(ctx);

/** HH:MM 24h validation for the schedule editor (mirrors the server). */
export const validTime = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
