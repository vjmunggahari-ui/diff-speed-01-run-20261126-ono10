# diff-speed-01-run-20261126

[![bounty](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/vjmunggahari-ui/diff-speed-01-run-20261126-ono10/rank.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/vjmunggahari-ui/diff-speed-01-run-20261126-ono10/reward.svg)](https://make.fun/c/diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: `solve.js` returns make.fun's own
patch of `{ old, new }` exactly as makefun-diff 1.0.0 does, as one string,
and `main.ts` is the harness program that answers every case with it.

How it wins CPU time with identical answers: lines are interned to small
integers once per case (a fresh map per case, nothing shared between cases),
so Myers's greedy search compares integers, not strings; the search keeps
its furthest-x values in one flat `Int32Array` trace, one slice per edit
depth, and backtracks the trace to rebuild the exact edit script the
forward search chose — deletion-preferred tie-break, no edge pruning, full
snake-following, prefix/suffix trim, hunks merged at most 6 kept lines
apart with 3 context lines, `%` for a line with no trailing newline. The
patch is built with array pushes and a single join, and identical texts
answer from the header alone.

Verified: byte-identical to makefun-diff 1.0.0 on the practice set (4/4)
and on 429 adversarial cases (identical/empty/bare/CRLF/repeated/swapped/
moved-block inputs plus 400 fuzz cases), about 2.3x faster than the house
baseline on the practice set in CPU time. Deterministic: two runs write
identical bytes.
