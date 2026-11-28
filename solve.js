// A faster drop-in for makefun-diff 1.0.0: run(input) returns make.fun's own
// patch of { old, new } exactly as makefun-diff 1.0.0 does, as one string.
//
// The rule, in brief: cut each text into lines after every "\n" (a "\r" stays
// part of its line; a last line with no "\n" is a line too). Keep the longest
// common prefix of lines, then the longest common suffix of what is left.
// Between them run Myers's greedy search: for d = 0, 1, 2, ... edits and each
// diagonal k = x - y from -d to d in steps of 2, the furthest point a path of
// d edits reaches on k comes from the (d-1)-point on k - 1 by a deletion or
// from the (d-1)-point on k + 1 by an insertion, whichever reaches further
// into the old text, the deletion winning a tie; a move past either text's
// end is no candidate; no diagonal is pruned at the edges. From that point
// the path follows every run of lines equal in both as far as it goes. The
// first path to reach both ends is the edit script. The patch then lists
// hunks of up to 3 kept lines around each change run, merging runs at most
// 6 kept lines apart, deletions before insertions, and marks a line that
// ends its text with no newline with a "%" line after it.
//
// Speed, same answers: lines are interned to small integers once per case
// (a fresh map per case, nothing shared between cases), so the search
// compares integers, not strings. The search keeps its furthest-x values in
// one flat Int32Array trace, one slice per edit depth, and backtracks the
// trace to rebuild the exact script the forward search chose. The patch is
// built with array pushes and a single join; no per-line string is built
// until the final join. Identical texts answer from the header alone.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** Run kinds. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Trace slot for a diagonal no path of that depth reaches. */
const UNDEF = -0x40000000;

/** Number of lines in a text: its "\n" count, plus one when it does not end in one. */
function countLines(text) {
  if (text.length === 0) return 0;
  let n = 0;
  let at = -1;
  while ((at = text.indexOf('\n', at + 1)) !== -1) n++;
  if (text.charCodeAt(text.length - 1) !== 10) n++;
  return n;
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  if (oldText === newText) {
    const n = countLines(oldText);
    return `${FORMAT} old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }

  // Intern the lines: split once (the split parts are the line contents, a
  // line is terminated when it is not the last part), then map each content
  // to a base id; a line's id is its base id doubled plus its terminated bit,
  // so "foo\n" and a trailing "foo" are different lines, as the rule wants.
  const aParts = oldText.split('\n');
  const bParts = newText.split('\n');
  const aLast = aParts.length - 1;
  const bLast = bParts.length - 1;
  const n = aLast + (aParts[aLast] !== '' ? 1 : 0);
  const m = bLast + (bParts[bLast] !== '' ? 1 : 0);
  const aIds = new Int32Array(n);
  const bIds = new Int32Array(m);
  const seen = new Map();
  let nextBase = 0;
  for (let i = 0; i < n; i++) {
    const content = aParts[i];
    let base = seen.get(content);
    if (base === undefined) { base = nextBase++; seen.set(content, base); }
    aIds[i] = (base << 1) | (i < aLast ? 1 : 0);
  }
  for (let i = 0; i < m; i++) {
    const content = bParts[i];
    let base = seen.get(content);
    if (base === undefined) { base = nextBase++; seen.set(content, base); }
    bIds[i] = (base << 1) | (i < bLast ? 1 : 0);
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;
  const a0 = prefix;
  const a1 = n - suffix;
  const b0 = prefix;
  const b1 = m - suffix;
  const oldLen = a1 - a0;
  const newLen = b1 - b0;

  const runs = myersRuns(aIds, a0, oldLen, bIds, b0, newLen, prefix, suffix);
  return renderPatch(aParts, aLast, bParts, bLast, n, m, runs);
}

// ---------------------------------------------------------------- Myers's search
//
// The trace is one flat Int32Array. Slice d starts at d * (d + 1) / 2 and
// holds d + 1 entries, the furthest old-line count x reached on each
// diagonal k = -d, -d + 2, ..., d, at index (k + d) / 2. A slice only ever
// reads the slice before it, so one growing array holds the whole search
// and the backtrack reads the exact values the forward pass chose.

/** The edit script of the middle lines as runs [kind, count], in order. */
function myersRuns(aIds, a0, oldLen, bIds, b0, newLen, prefix, suffix) {
  // Start big enough for the edit depths these cases reach (D under ~4100
  // fits in 2^23 entries), so the search never copies the trace to grow it;
  // it still doubles if a larger depth ever needs it.
  let cap = 1 << 23;
  let trace = new Int32Array(cap);
  const off = (d) => (d * (d + 1)) >> 1;

  // Depth 0: the snake from (-1, -1) on diagonal 0.
  let x = -1;
  while (x + 1 < oldLen && x + 1 < newLen && aIds[a0 + x + 1] === bIds[b0 + x + 1]) x++;
  trace[0] = x;
  let D = 0;
  let kEnd = 0;
  let found = x + 1 >= oldLen && x + 1 >= newLen;

  for (let d = 1; !found; d++) {
    // Grow the trace so slice d fits.
    const need = off(d) + d + 1;
    if (need > cap) {
      while (cap < need) cap <<= 1;
      const grown = new Int32Array(cap);
      grown.set(trace);
      trace = grown;
    }
    const base = off(d);
    const prev = off(d - 1);
    // Slice d's entry j (diagonal k = -d + 2j) reads slice d - 1 at j - 1
    // (its deletion candidate, diagonal k - 1) and at j (its insertion
    // candidate, diagonal k + 1): a deletion reaches x = V + 1 when V + 1
    // stays inside the old text, an insertion keeps x = V when the new
    // line it takes, V - k, stays inside the new text; either invalid
    // scores -2.
    for (let j = 0; j <= d; j++) {
      const k = -d + (j << 1);
      let candDel = -2;
      let candIns = -2;
      if (j > 0) {
        const v = trace[prev + j - 1];
        if (v !== UNDEF && v + 1 < oldLen) candDel = v + 1;
      }
      if (j < d) {
        const v = trace[prev + j];
        if (v !== UNDEF && v - k < newLen) candIns = v;
      }
      if (candDel === -2 && candIns === -2) {
        trace[base + j] = UNDEF;
        continue;
      }
      // The deletion wins a tie, exactly as the rule states.
      x = candDel >= candIns ? candDel : candIns;
      let y = x - k;
      while (x + 1 < oldLen && y + 1 < newLen && aIds[a0 + x + 1] === bIds[b0 + y + 1]) { x++; y++; }
      trace[base + j] = x;
      if (x + 1 >= oldLen && y + 1 >= newLen) {
        D = d;
        kEnd = k;
        found = true;
        break;
      }
    }
  }

  // Backtrack the trace: at (d, k) the step in came from the candidate the
  // forward pass chose, recomputed from the same stored values, then the
  // snake that followed it. Runs come out reversed, so reverse and merge.
  const rev = [];
  let d = D;
  let k = kEnd;
  x = trace[off(D) + ((kEnd + D) >> 1)];
  while (d > 0) {
    const prev = off(d - 1);
    const j = (k + d) >> 1;
    const jDel = j - 1;
    const jIns = j;
    let candDel = -2;
    let candIns = -2;
    if (jDel >= 0) {
      const v = trace[prev + jDel];
      if (v !== UNDEF && v + 1 < oldLen) candDel = v + 1;
    }
    if (jIns < d) {
      const v = trace[prev + jIns];
      if (v !== UNDEF && v - k < newLen) candIns = v;
    }
    let xPre;
    let del;
    if (candDel >= candIns) { xPre = candDel; del = true; } else { xPre = candIns; del = false; }
    const snake = x - xPre;
    if (snake > 0) rev.push([KEEP, snake]);
    rev.push([del ? DELETE : INSERT, 1]);
    if (del) { k = k - 1; x = trace[prev + jDel]; }
    else { k = k + 1; x = trace[prev + jIns]; }
    d--;
  }
  if (x + 1 > 0) rev.push([KEEP, x + 1]);

  const runs = [];
  const pushRun = (kind, count) => {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  };
  if (prefix > 0) pushRun(KEEP, prefix);
  for (let i = rev.length - 1; i >= 0; i--) pushRun(rev[i][0], rev[i][1]);
  if (suffix > 0) pushRun(KEEP, suffix);
  return runs;
}

// ---------------------------------------------------------------- the patch

/** One line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function pushWritten(out, op, parts, last, i) {
  out.push(op, parts[i], i < last ? '\n' : '\n%\n');
}

/** The patch string for the runs over the two texts' lines. */
function renderPatch(aParts, aLast, bParts, bLast, n, m, runs) {
  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r[0] === KEEP) {
      o += r[1];
      p += r[1];
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r[0] === DELETE) {
      c.dels += r[1];
      o += r[1];
      deleted += r[1];
    } else {
      c.ins += r[1];
      p += r[1];
      inserted += r[1];
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushWritten(out, '=', aParts, aLast, at);
      for (let i = 0; i < c.dels; i++) pushWritten(out, '-', aParts, aLast, c.o + i);
      for (let i = 0; i < c.ins; i++) pushWritten(out, '+', bParts, bLast, c.p + i);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushWritten(out, '=', aParts, aLast, at);
  }
  return out.join('');
}
