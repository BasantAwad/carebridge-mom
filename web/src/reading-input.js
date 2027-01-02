// Reading a number the way she actually types it (docs/DECISIONS.md ADR-015).
// Two bugs lived here on 2027-01-02, both of which told her a good reading was "not logical":
// - an empty box was Number('') = 0, and 0 is outside every physiological range, so a half-filled form blamed the
//   reading instead of saying which box was still empty;
// - an Arabic keyboard types ٠١٢٣٤٥٦٧٨٩, and a <input type="number"> silently drops them, so a form that looked
//   filled reached the app as nothing at all. The boxes are text now, and the digits are converted here.

/** Arabic-Indic (٠-٩) and Persian (۰-۹) digits to ASCII, minus the separators a phone keyboard inserts. */
export function toAsciiDigits(raw) {
  return String(raw ?? '')
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\u066B]/g, '.')                        // Arabic decimal separator: a point, not something to drop
    .replace(/[\u066C\u060C,\u00A0\s]/g, '');
}

/** A typed box as a number, or null when it is empty or is not a number. Never 0 for an empty box. */
export function parseField(raw) {
  const s = toAsciiDigits(raw);
  if (!s || !/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Which boxes are still empty for this kind of reading: ['sys'], ['dia'], ['glu'], or [] when it is complete. */
export function missingFields({ kind, sys, dia, glu }) {
  const out = [];
  if (kind === 'BP') { if (sys == null) out.push('sys'); if (dia == null) out.push('dia'); }
  else if (glu == null) out.push('glu');
  return out;
}
