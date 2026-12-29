// Small deterministic text utilities: tokenization + TF cosine similarity.
// Used by the local adapter to mimic Meko's hybrid (semantic + keyword)
// retrieval offline. The real Meko adapter delegates ranking to Meko itself.

const STOPWORDS = new Set(
  ('a an the and or but if then else when while of at by for with about into through after over ' +
    'between out against during without before under around among i you he she it we they me him her us them ' +
    'my your his its our their mine yours this that these those am is are was were be been being have has had ' +
    'do does did will would shall should can could may might must not no yes so too very just as to in on from ' +
    'please help thanks thank hi hello team support issue problem getting get got keeps keep still already')
    .split(' '),
);

export function tokenize(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

function termFreq(tokens) {
  const tf = new Map();
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
  return tf;
}

/** Cosine similarity between two texts, 0..1. Deterministic. */
export function similarity(a, b) {
  const ta = termFreq(tokenize(a));
  const tb = termFreq(tokenize(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const v of ta.values()) na += v * v;
  for (const v of tb.values()) nb += v * v;
  for (const [term, v] of ta) {
    const w = tb.get(term);
    if (w) dot += v * w;
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Rough token estimate used for the metrics harness (chars / 4). */
export function estimateTokens(text) {
  return Math.ceil((text || '').length / 4);
}
