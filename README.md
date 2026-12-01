[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/dylikeu/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/dylikeu/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

# Rubik's Cube Solver — two-phase, from scratch

A Rubik's cube solver written from scratch in a single TypeScript file
(`main.ts`, no dependencies, no solver library vendored): Herbert
Kociemba's two-phase algorithm, with every pruning table generated at
runtime from the cube mechanics. It answers a set of 10 scrambled cubes
in one run.

## Practice-set result

| | score | moves |
| --- | --- | --- |
| This solver | **666,433** | 16, 20, 19, 21, 19, 20, 20, 19, 20, 20 |
| House baseline (two-phase 1.0.0) | 564,967 | 21–22 |

Each execution takes ~16 s of the 60 s wall budget, and two executions
write byte-identical outputs (the search is budgeted by node count, never
by the wall clock).

## How it works

- **Phase 1** drives the cube into the subgroup G1 (corners and edges
  oriented, the four UD-slice edges inside the slice) by iterative
  deepening over the exact phase-1 depth, pruned by the max of two
  combined tables: slice-combination × edge-flip (2048 × 495) and
  slice-combination × corner-twist (2187 × 495).
- **Phase 2** finishes inside G1 with only U, D, U2, D2, R2, L2, F2, B2,
  pruned by the max of two combined tables: slice-permutation × corner
  permutation and slice-permutation × U/D edge permutation (24 × 40320
  each). Every phase-2 search only accepts a total shorter than the best
  so far, so each improvement tightens the whole search.
- Coordinates, move tables and pruning tables are all generated at
  runtime from the cubie model; nothing is shipped precomputed.

## Run

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
# writes out/<id>/solution.txt for each cube: a move string in the
# half-turn metric (U, U2, U', R, ... B'), one move per token.
```

Input is `cube.txt` per cube: the 54-letter facelet string in Kociemba
order (faces U, R, F, D, L, B). The program reads
`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` (defaults `/input` /
`/output`, as the harness sets them).

## License

MIT — see `LICENSE`.
