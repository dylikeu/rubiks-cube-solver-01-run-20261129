// A Rubik's cube solver: Herbert Kociemba's two-phase algorithm, implemented
// from scratch in this file. No solver library is used or vendored; every
// table is generated at runtime from the cube mechanics below, and the search
// is an iterative-deepening depth-first search over the two phases.
//
// Phase 1 drives the cube into the subgroup G1 (all corners and edges
// oriented, the four UD-slice edges inside the slice) using the 18 face
// moves. Phase 2 finishes inside G1 using only U, D, U2, D2, R2, L2, F2, B2.
// Both phases are guided by pruning tables built by breadth-first search
// over the phase coordinates. Work is budgeted by node count, never by the
// wall clock, so two runs write the same bytes.
//
// The cube mechanics (facelet order, the six face turns) follow the
// competition's published subject definition: Kociemba facelet order
// U, R, F, D, L, B, half-turn metric, moves U, U2, U', R, ... B'.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB (0..7);
// Edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR (0..11).
const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
const [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

// The six clockwise face turns, as cubie permutations and orientation
// changes. For a turn m: the cubie now at position `to` came from position
// m.cp[to] with its orientation shifted by m.co[to] (corners, mod 3), and
// likewise for edges with m.ep / m.eo (mod 2).
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor(o?: Cube) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube {
    return new Cube(this);
  }
  /** This cube times the face turn `b` (corners then edges). */
  applyBasic(b: { cp: number[]; co: number[]; ep: number[]; eo: number[] }): Cube {
    const cp = new Array<number>(8);
    const co = new Array<number>(8);
    for (let to = 0; to < 8; to++) {
      const from = b.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + b.co[to]) % 3;
    }
    const ep = new Array<number>(12);
    const eo = new Array<number>(12);
    for (let to = 0; to < 12; to++) {
      const from = b.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + b.eo[to]) % 2;
    }
    this.cp = cp;
    this.co = co;
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  /** Move number m: face * 3 + power (0 quarter, 1 half, 2 counter-quarter). */
  turn(m: number): Cube {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.applyBasic(face);
    return this;
  }
  apply(moves: readonly number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
}

// Facelet positions (0-based) of each cubie in Kociemba order, derived from
// the net: U1..U9, R1..R9, F1..F9, D1..D9, L1..L9, B1..B9, row by row.
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The cube a 54-letter facelet string names, or null when it names none. */
function fromFacelets(s: string): Cube | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

/** The 54-letter facelet string of a cube. */
function toFacelets(c: Cube): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------- Coordinates ----------
// Phase 1: twist (corner orientation, 3^7 = 2187), flip (edge orientation,
// 2^11 = 2048), slice (which 4 of the 12 slots hold a UD-slice edge and in
// which order: C(12,4) * 4! = 11880). G1 is twist = flip = 0 and slice =
// 11856 (slice edges in slots 8..11, in order).
// Phase 2: cp (corner permutation, 8! = 40320), ep (permutation of the 8
// non-slice edges, 8! = 40320), sliceP (permutation of the 4 slice edges
// inside the slice, 4! = 24). Solved is 0, 0, 0.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const C = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};

function twistOf(c: Cube): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
function flipOf(c: Cube): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}
function sliceOf(c: Cube): number {
  const slots: number[] = [];
  const order: number[] = [];
  for (let s = 0; s < 12; s++) {
    if (c.ep[s] >= 8) {
      slots.push(s);
      order.push(c.ep[s] - 8);
    }
  }
  const comb = C(slots[3], 4) + C(slots[2], 3) + C(slots[1], 2) + C(slots[0], 1);
  let perm = 0;
  for (let i = 0; i < 4; i++) {
    let v = order[i];
    for (let j = 0; j < i; j++) if (order[j] < order[i]) v--;
    perm = perm * (4 - i) + v;
  }
  return comb * 24 + perm;
}
function permIndex(p: readonly number[]): number {
  let idx = 0;
  for (let i = 0; i < p.length; i++) {
    let v = p[i];
    for (let j = 0; j < i; j++) if (p[j] < p[i]) v--;
    idx = idx * (p.length - i) + v;
  }
  return idx;
}
function cpOf(c: Cube): number {
  return permIndex(c.cp);
}
function epOf(c: Cube): number {
  return permIndex(c.ep.slice(0, 8));
}
function slicePOf(c: Cube): number {
  return permIndex([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]);
}

// Cubes carrying one coordinate, everything else solved. Used only to
// generate the move tables below.
function cubeFromTwist(t: number): Cube {
  const c = new Cube();
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = t % 3;
    s += c.co[i];
    t = (t / 3) | 0;
  }
  c.co[7] = (3 - (s % 3)) % 3;
  return c;
}
function cubeFromFlip(f: number): Cube {
  const c = new Cube();
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = f % 2;
    s += c.eo[i];
    f = (f / 2) | 0;
  }
  c.eo[11] = s % 2;
  return c;
}
function cubeFromSlice(s: number): Cube {
  const c = new Cube();
  const comb = (s / 24) | 0;
  let perm = s % 24;
  // Unrank the combination: the four slots holding slice edges.
  const slots: number[] = [];
  let rest = comb;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (C(n + 1, k) <= rest) n++;
    slots.push(n);
    rest -= C(n, k);
  }
  slots.sort((a, b) => a - b);
  // Unrank the permutation of the four slice edges over those slots.
  const avail = [0, 1, 2, 3];
  const order: number[] = [];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const d = (perm / f) | 0;
    perm %= f;
    order.push(avail.splice(d, 1)[0]);
  }
  const used = new Set(slots);
  const restEdges = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0;
  for (let pos = 0; pos < 12; pos++) {
    if (used.has(pos)) c.ep[pos] = 8 + order[si++];
    else c.ep[pos] = restEdges.shift() as number;
  }
  return c;
}
function cubeFromPerm(p: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out: number[] = [];
  let rest = p;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (rest / f) | 0;
    rest %= f;
    out.push(avail.splice(d, 1)[0]);
  }
  return out;
}
function cubeFromCP(p: number): Cube {
  const c = new Cube();
  c.cp = cubeFromPerm(p, 8);
  return c;
}
function cubeFromEP(p: number): Cube {
  const c = new Cube();
  c.ep = cubeFromPerm(p, 8).concat([8, 9, 10, 11]);
  return c;
}
function cubeFromSliceP(p: number): Cube {
  const c = new Cube();
  c.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(cubeFromPerm(p, 4).map((v) => v + 8));
  return c;
}

// ---------- Move tables (generated at runtime) ----------
// twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m] for the
// 18 face moves; cpMove / epMove / slicePermMove for the 10 phase-2 moves
// (indexed by position in P2_MOVES).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2

let twistMove: Int32Array;
let flipMove: Int32Array;
let sliceMove: Int32Array;
let cpMove: Int32Array;
let epMove: Int32Array;
let slicePermMove: Int32Array;

function buildMoveTables(): void {
  twistMove = new Int32Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(cubeFromTwist(t).turn(m));
  }
  flipMove = new Int32Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    for (let m = 0; m < 18; m++) flipMove[f * 18 + m] = flipOf(cubeFromFlip(f).turn(m));
  }
  sliceMove = new Int32Array(11880 * 18);
  for (let s = 0; s < 11880; s++) {
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = sliceOf(cubeFromSlice(s).turn(m));
  }
  cpMove = new Int32Array(40320 * 10);
  for (let p = 0; p < 40320; p++) {
    for (let mi = 0; mi < 10; mi++) cpMove[p * 10 + mi] = cpOf(cubeFromCP(p).turn(P2_MOVES[mi]));
  }
  epMove = new Int32Array(40320 * 10);
  for (let p = 0; p < 40320; p++) {
    for (let mi = 0; mi < 10; mi++) epMove[p * 10 + mi] = epOf(cubeFromEP(p).turn(P2_MOVES[mi]));
  }
  slicePermMove = new Int32Array(24 * 10);
  for (let p = 0; p < 24; p++) {
    for (let mi = 0; mi < 10; mi++) slicePermMove[p * 10 + mi] = slicePOf(cubeFromSliceP(p).turn(P2_MOVES[mi]));
  }
}

// ---------- Pruning tables (breadth-first search) ----------
// sliceCornerPrun[sp * 40320 + cp]: exact phase-2 distance of the
// (slice permutation, corner permutation) pair. sliceEdgePrun[sp * 40320 +
// ep]: exact phase-2 distance of the (slice permutation, U/D edge
// permutation) pair. Each is an admissible heuristic (never overestimates),
// and the phase-2 search takes the max of the pair: the combined tables
// capture how the two coordinates interact, which either one alone misses.

let sliceCornerPrun: Int8Array;
let sliceEdgePrun: Int8Array;

function bfsPrun(size: number, start: number, expand: (idx: number, out: (nidx: number) => void) => void): Int8Array {
  const prun = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  prun[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const idx = queue[head++];
    const d = prun[idx] + 1;
    expand(idx, (nidx) => {
      if (prun[nidx] < 0) {
        prun[nidx] = d;
        queue[tail++] = nidx;
      }
    });
  }
  return prun;
}

function buildPruningTables(): void {
  sliceCornerPrun = bfsPrun(24 * 40320, 0, (idx, put) => {
    const sp = (idx / 40320) | 0;
    const cp = idx % 40320;
    const sb = sp * 10;
    const cb = cp * 10;
    for (let mi = 0; mi < 10; mi++) put(slicePermMove[sb + mi] * 40320 + cpMove[cb + mi]);
  });
  sliceEdgePrun = bfsPrun(24 * 40320, 0, (idx, put) => {
    const sp = (idx / 40320) | 0;
    const ep = idx % 40320;
    const sb = sp * 10;
    const eb = ep * 10;
    for (let mi = 0; mi < 10; mi++) put(slicePermMove[sb + mi] * 40320 + epMove[eb + mi]);
  });
}

// ---------- Phase-1 combined tables ----------
// The slice coordinate splits into a combination (which 4 of the 12 slots
// hold a UD-slice edge, 495 values) and a permutation (their order, 24).
// Only the combination interacts with the orientations in phase 1, so the
// two tables below pair it with the flip (2048 x 495) and the twist
// (2187 x 495) — about a million entries each, exact distances in that
// projected space, and together a far tighter phase-1 heuristic than
// either orientation or the slice alone. The solved combination is 494
// (slice edges in slots 8..11), so both searches start at index 494.
let sliceCombMove: Int32Array;
let sliceFlipPrun: Int8Array;
let sliceTwistPrun: Int8Array;

function buildSliceTables(): void {
  sliceCombMove = new Int32Array(495 * 18);
  for (let c = 0; c < 495; c++) {
    for (let m = 0; m < 18; m++) sliceCombMove[c * 18 + m] = (sliceMove[(c * 24) * 18 + m] / 24) | 0;
  }
  sliceFlipPrun = bfsPrun(2048 * 495, 494, (idx, put) => {
    const flip = (idx / 495) | 0;
    const comb = idx % 495;
    const fb = flip * 18;
    const cb = comb * 18;
    for (let m = 0; m < 18; m++) put(flipMove[fb + m] * 495 + sliceCombMove[cb + m]);
  });
  sliceTwistPrun = bfsPrun(2187 * 495, 494, (idx, put) => {
    const twist = (idx / 495) | 0;
    const comb = idx % 495;
    const tb = twist * 18;
    const cb = comb * 18;
    for (let m = 0; m < 18; m++) put(twistMove[tb + m] * 495 + sliceCombMove[cb + m]);
  });
}

// ---------- Search ----------
// Work budget: a fixed number of search nodes per cube. Node counts are
// deterministic, so the same input always yields the same output.
//
// Phase 1 is an iterative-deepening search over the exact phase-1 depth
// d1 = 0, 1, 2, ... : for each d1, a depth-first search enumerates every
// path of that length into the subgroup G1 (all corners and edges oriented,
// the UD-slice edges inside the slice), pruned by dist1, the max of the two
// combined tables above. Each G1 state is finished by a phase-2 search
// (iterative deepening from its dist2 lower bound) that only accepts a
// total shorter than the best so far, so every improvement tightens both
// the d1 loop and the phase-2 bound. A phase-1 path whose last move is
// itself a phase-2 move is skipped: the state was already reached shorter.
// One phase-2 search may spend at most P2_NODE_CAP nodes, so a single hard
// state can never eat the cube's whole budget.
const NODES_PER_CUBE = 35000000;
const P2_NODE_CAP = 200000;
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face: U<->D, R<->L, F<->B

const P2_SET = new Uint8Array(18);
for (const m of P2_MOVES) P2_SET[m] = 1;

const p1path = new Int16Array(23);
const p2path = new Int16Array(19);

let nodes = 0;
let nodeLimit = 0;
let aborted = false;
let p2cutoff = false;
let p2Deadline = 0;
let bestLen = 23;
let bestMoves: number[] | null = null;
let baseCube: Cube;

/** Phase-1 distance lower bound: max of the (flip, slice) and
 * (twist, slice) combined tables. */
const dist1 = (flip: number, twist: number, comb: number): number => {
  const a = sliceFlipPrun[flip * 495 + comb];
  const b = sliceTwistPrun[twist * 495 + comb];
  return a > b ? a : b;
};
/** Phase-2 distance lower bound: max of the (slice, corner) and
 * (slice, edge) combined tables. */
const dist2 = (cp: number, ep: number, sp: number): number => {
  const a = sliceCornerPrun[sp * 40320 + cp];
  const b = sliceEdgePrun[sp * 40320 + ep];
  return a > b ? a : b;
};

/** Phase-2 depth-first search to `maxDepth`. Goal checked on entry, so a
 * solution of any length up to maxDepth is accepted. Returns true when a
 * solution was found; its length is left in `foundDepth2`. */
let foundDepth2 = 0;
function dfs2(depth: number, maxDepth: number, cp: number, ep: number, sp: number): boolean {
  nodes++;
  if (nodes > nodeLimit) {
    aborted = true;
    return false;
  }
  if (nodes > p2Deadline) {
    p2cutoff = true;
    return false;
  }
  if (cp === 0 && ep === 0 && sp === 0) {
    foundDepth2 = depth;
    return true;
  }
  if (depth === maxDepth) return false;
  if (dist2(cp, ep, sp) > maxDepth - depth) return false;
  const prevFace = depth > 0 ? (P2_MOVES[p2path[depth - 1]] / 3) | 0 : -1;
  for (let mi = 0; mi < 10; mi++) {
    const f = (P2_MOVES[mi] / 3) | 0;
    if (f === prevFace) continue;
    // Opposite faces commute: keep only one order of each opposite pair
    // (the larger face second), so U D and D U are not both tried.
    if (prevFace >= 0 && OPP[f] === prevFace && f < prevFace) continue;
    p2path[depth] = mi;
    if (dfs2(depth + 1, maxDepth, cpMove[cp * 10 + mi], epMove[ep * 10 + mi], slicePermMove[sp * 10 + mi])) return true;
    if (aborted || p2cutoff) return false;
  }
  return false;
}

/** Shortest phase-2 solution within `limit` moves, or null. Iterative
 * deepening from the heuristic lower bound, so the first hit is minimal. */
function search2Best(cp: number, ep: number, sp: number, limit: number): number[] | null {
  const lo = dist2(cp, ep, sp);
  p2Deadline = nodes + P2_NODE_CAP;
  p2cutoff = false;
  for (let d = lo; d <= limit; d++) {
    if (dfs2(0, d, cp, ep, sp)) {
      const out: number[] = [];
      for (let i = 0; i < foundDepth2; i++) out.push(P2_MOVES[p2path[i]]);
      return out;
    }
    if (aborted || p2cutoff) return null;
  }
  return null;
}

/** Try to finish the G1 state reached by the phase-1 path in
 * p1path[0..d1): a phase-2 solution that beats the best total so far. */
function tryPhase2(d1: number): void {
  const c = baseCube.clone();
  for (let i = 0; i < d1; i++) c.turn(p1path[i]);
  const cp = cpOf(c);
  const ep = epOf(c);
  const sp = slicePOf(c);
  const lim = Math.min(bestLen - 1 - d1, 18);
  if (lim < 0 || dist2(cp, ep, sp) > lim) return;
  const m2 = search2Best(cp, ep, sp, lim);
  if (m2 !== null) {
    const total = d1 + m2.length;
    if (total < bestLen) {
      bestLen = total;
      bestMoves = [];
      for (let i = 0; i < d1; i++) bestMoves.push(p1path[i]);
      for (const m of m2) bestMoves.push(m);
    }
  }
}

/** Phase-1 depth-first search for paths of exactly `togo` more moves into
 * G1, from the state (flip, twist, comb). Consecutive moves on one face
 * are skipped (they merge into one move), and of two commuting opposite-
 * face moves only the canonical order is tried, so no shortest solution
 * is lost. */
function dfs1(depth: number, togo: number, flip: number, twist: number, comb: number, lastFace: number): void {
  nodes++;
  if (nodes > nodeLimit) {
    aborted = true;
    return;
  }
  if (togo === 0) {
    if (dist1(flip, twist, comb) === 0) {
      // In G1. Skip when the last move is itself a phase-2 move: the state
      // was already in G1 before it, so it was reached shorter.
      if (depth === 0 || !P2_SET[p1path[depth - 1]]) tryPhase2(depth);
    }
    return;
  }
  if (dist1(flip, twist, comb) > togo) return;
  for (let f = 0; f < 6; f++) {
    if (f === lastFace) continue;
    if (lastFace >= 0 && OPP[f] === lastFace && f < lastFace) continue;
    for (let p = 0; p < 3; p++) {
      const m = f * 3 + p;
      p1path[depth] = m;
      dfs1(depth + 1, togo - 1, flipMove[flip * 18 + m], twistMove[twist * 18 + m], sliceCombMove[comb * 18 + m], f);
      if (aborted) return;
    }
  }
}

/** Solve one cube: iterative deepening over the phase-1 depth, each depth
 * finished by a phase-2 search that only accepts a shorter total, until
 * the node budget runs out or no shorter total is possible. */
function solveCube(cube: Cube): number[] {
  baseCube = cube;
  nodes = 0;
  nodeLimit = NODES_PER_CUBE;
  aborted = false;
  bestLen = 23;
  bestMoves = null;
  const flip = flipOf(cube);
  const twist = twistOf(cube);
  const comb = (sliceOf(cube) / 24) | 0;
  for (let d1 = 0; d1 < bestLen && !aborted; d1++) {
    dfs1(0, d1, flip, twist, comb, -1);
  }
  return bestMoves ?? [];
}

// ---------- Entry point ----------

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruningTables();
buildSliceTables();

for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
