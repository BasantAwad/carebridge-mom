// Offline drug search (Arabic + English). Pure functions; data comes from drug_catalog.json (empty until real, sourced data is added).
// Arabizi (e.g. "vit") is NOT handled yet: no guessing at transliteration. See docs/ROADMAP.md.
const AR_DIACRITICS = /[\u064B-\u065F\u0670\u0640]/g; // tashkeel + tatweel

export function normalize(s) {
  return String(s ?? '').toLowerCase().replace(AR_DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
}

/** Ranked search: brand prefix (3) > word prefix in brand (2) > generic prefix (1.5) > substring anywhere (1). */
export function searchCatalog(items, query, limit = 8) {
  const q = normalize(query);
  if (q.length < 2) return [];
  const scored = [];
  for (const it of items) {
    const brands = [it.brand_en, it.brand_ar].map(normalize).filter(Boolean);
    const generic = normalize(it.generic);
    let score = 0;
    if (brands.some(b => b.startsWith(q))) score = 3;
    else if (brands.some(b => b.split(' ').some(w => w.startsWith(q)))) score = 2;
    else if (generic.startsWith(q) || generic.split(' ').some(w => w.startsWith(q))) score = 1.5;
    else if (brands.some(b => b.includes(q)) || generic.includes(q)) score = 1;
    if (score) scored.push({ it, score });
  }
  return scored.sort((a, b) => b.score - a.score || String(a.it.brand_en).localeCompare(String(b.it.brand_en))).slice(0, limit).map(x => x.it);
}
