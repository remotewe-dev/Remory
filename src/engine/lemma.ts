/**
 * Generates ordered morphological lemma candidates for common English inflections.
 */
export function generateLemmaCandidates(rawWord: string): string[] {
  const clean = rawWord
    .replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '')
    .toLowerCase();
  if (!clean) return [];

  const list: string[] = [clean];
  const add = (cand: string) => {
    if (cand.length >= 2 && !list.includes(cand)) list.push(cand);
  };

  if (clean.endsWith("'s") || clean.endsWith("’s")) {
    add(clean.slice(0, -2));
  }

  if (clean.endsWith('ies') && clean.length > 4) {
    add(`${clean.slice(0, -3)}y`);
  }
  if (clean.endsWith('ves') && clean.length > 4) {
    add(`${clean.slice(0, -3)}f`);
    add(`${clean.slice(0, -3)}fe`);
  }
  if (clean.endsWith('es') && clean.length > 3) {
    add(clean.slice(0, -2));
  }
  if (clean.endsWith('s') && !clean.endsWith('ss') && clean.length > 3) {
    add(clean.slice(0, -1));
  }

  if (clean.endsWith('ied') && clean.length > 4) {
    add(`${clean.slice(0, -3)}y`);
  }
  if (clean.endsWith('ed') && clean.length > 4) {
    const base = clean.slice(0, -2);
    add(base);
    add(`${base}e`);
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      add(base.slice(0, -1));
    }
  }

  if (clean.endsWith('ing') && clean.length > 5) {
    const base = clean.slice(0, -3);
    add(base);
    add(`${base}e`);
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      add(base.slice(0, -1));
    }
  }

  if (clean.endsWith('ily') && clean.length > 5) {
    add(`${clean.slice(0, -3)}y`);
  } else if (clean.endsWith('ly') && clean.length > 4) {
    add(clean.slice(0, -2));
  }

  if (clean.endsWith('ier') && clean.length > 4) add(`${clean.slice(0, -3)}y`);
  if (clean.endsWith('iest') && clean.length > 5) add(`${clean.slice(0, -4)}y`);
  if (clean.endsWith('er') && clean.length > 4) {
    add(clean.slice(0, -2));
    add(`${clean.slice(0, -2)}e`);
  }

  return list;
}
