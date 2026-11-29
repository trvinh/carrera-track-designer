'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../docs/solver.js');

const OPT = (o) => Object.assign({}, S.DEFAULTS, o);
const close = (seq) => S.analyse(seq, OPT({ maxBridges: 2 }));

test('six 60° curves make a full circle', () => {
  let x = 0, y = 0, h = 0;
  for (let i = 0; i < 6; i++) { const r = S.placePiece('C1', 1, x, y, h, 0, 50); x = r.x; y = r.y; h = r.h; }
  assert.ok(Math.hypot(x, y) < 1e-6);
  assert.equal(h % 360, 0);
});

test('an oval closes exactly and has no crossings', () => {
  const half = [['C1', 1], ['C1', 1], ['C1', 1]];
  const seq = [['SF', 0], ['S', 0], ...half, ['S', 0], ['S', 0], ...half];
  const a = close(seq);
  assert.ok(a.closeErr < 1e-6);
  assert.equal(a.crossings.length, 0);
  assert.equal(a.ok, true);
});

test('parallel overlapping track is rejected (cannot be bridged)', () => {
  // with an absurdly wide track the two straights of an oval overlap side by side
  const seq = [['SF', 0], ['S', 0], ['C1', 1], ['C1', 1], ['C1', 1], ['S', 0], ['S', 0], ['C1', 1], ['C1', 1], ['C1', 1]];
  const a = S.analyse(seq, OPT({ maxBridges: 2, trackWidth: 1000 }));
  assert.equal(a.ok, false);
});

test('shape key ignores start position, driving direction and mirroring', () => {
  const seq = [['SF', 0], ['S', 0], ['C1', 1], ['C1', 1], ['C1', 1], ['S', 0], ['S', 0], ['C1', 1], ['C1', 1], ['C1', 1], ['S', 0]];
  const mirrored = seq.map(([t, d]) => [t, -d]);
  const rotated = [...seq.slice(3), ...seq.slice(0, 3)];
  assert.equal(S.shapeKey(seq), S.shapeKey(mirrored));
  assert.equal(S.shapeKey(seq), S.shapeKey(rotated));
});

function checkSolution(sol, inv, opt) {
  // every piece used exactly
  const used = {};
  for (const [t] of sol.seq) used[t] = (used[t] || 0) + 1;
  for (const [t, n] of Object.entries(inv)) if (n > 0 && opt.useAll !== false) assert.equal(used[t], n, `count of ${t}`);
  assert.ok(sol.closeErr <= (opt.closeTol ?? S.DEFAULTS.closeTol) + 1e-9);
  // independent re-validation
  const a = S.analyse(sol.seq, OPT(opt));
  assert.equal(a.ok, true, a.reason);
  // the start/finish piece is on the floor
  assert.equal(sol.pieces[0].z0, 0);
  assert.equal(sol.pieces[0].z1, 0);
  // ramps never exceed the grade (allow 1 mm for rounding per sample)
  const g = opt.maxGrade ?? S.DEFAULTS.maxGrade;
  for (let i = 1; i < sol.pts.length; i++) {
    const p = sol.pts[i - 1], q = sol.pts[i];
    assert.ok(Math.abs(q.z - p.z) <= g * (q.s - p.s) + 1.01, `grade at s=${q.s}`);
  }
  // every overlap has full clearance
  const H = opt.clearance ?? S.DEFAULTS.clearance;
  for (const [p, q] of a.overlaps) assert.ok(Math.abs(a.z(p.s) - a.z(q.s)) >= H - 1e-6);
}

test('22 straights + 8 curves without bridges: closed, non-crossing loops', () => {
  const inv = { SF: 1, S: 21, C1: 8 };
  const opt = { maxBridges: 0, timeBudgetMs: 3000 };
  const r = S.solve(inv, opt);
  assert.ok(r.solutions.length > 10);
  for (const s of r.solutions) { assert.equal(s.bridges, 0); checkSolution(s, inv, opt); }
});

test('22 straights + 8 curves with one bridge: every layout is buildable', () => {
  const inv = { SF: 1, S: 21, C1: 8 };
  const opt = { maxBridges: 1, minBridges: 1, timeBudgetMs: 4000 };
  const r = S.solve(inv, opt);
  assert.ok(r.solutions.length > 5);
  for (const s of r.solutions) { assert.equal(s.bridges, 1); checkSolution(s, inv, opt); }
});

test('mixed curve radii still produce valid layouts', () => {
  const inv = { SF: 1, S: 15, C1: 8, C2: 8 };
  const opt = { maxBridges: 1, timeBudgetMs: 3000 };
  const r = S.solve(inv, opt);
  assert.ok(r.solutions.length > 0);
  for (const s of r.solutions.slice(0, 20)) checkSolution(s, inv, opt);
});

test('too few curves for a full turn gives no layout', () => {
  const r = S.solve({ SF: 1, S: 10, C1: 4 }, { timeBudgetMs: 500 });
  assert.equal(r.solutions.length, 0);
});

test('same seed gives the same answer', () => {
  const inv = { SF: 1, S: 13, C1: 6 };
  const a = S.solve(inv, { maxBridges: 0, timeBudgetMs: 5000 }).solutions.map((s) => s.key).sort();
  const b = S.solve(inv, { maxBridges: 0, timeBudgetMs: 5000 }).solutions.map((s) => s.key).sort();
  assert.deepEqual(a, b);
});

test('special pieces: lane changers, double, check lane are all used', () => {
  const inv = { SF: 1, S: 15, C1: 8, LCL: 1, LCR: 1, DLC: 1, CHK: 1 };
  const opt = { maxBridges: 0, timeBudgetMs: 2000 };
  const r = S.solve(inv, opt);
  assert.ok(r.solutions.length > 0);
  for (const s of r.solutions) {
    const used = {};
    for (const [t] of s.seq) used[t] = (used[t] || 0) + 1;
    for (const t of ['LCL', 'LCR', 'DLC', 'CHK']) assert.equal(used[t], 1, t);
    // specials replace standard straights: 15 S + 2+2+2+1 units of special length
    assert.equal(used.S, 15);
    assert.ok(S.analyse(s.seq, OPT(opt)).ok);
  }
});

test('pit lane sits on the floor with a clear road on its left', () => {
  const inv = { SF: 1, S: 18, C1: 8, PIT: 1, MONO: 1 };
  const opt = { maxBridges: 1, timeBudgetMs: 3000 };
  const r = S.solve(inv, opt);
  assert.ok(r.solutions.length > 0);
  for (const s of r.solutions) {
    assert.equal(s.pits.length, 1);
    const pc = s.pieces[s.pits[0].piece];
    assert.equal(pc.type, 'PIT');
    assert.ok(Math.abs(pc.s1 - pc.s0 - 4 * 345) < 1e-6); // set (3 straights) + 1 extension
    assert.equal(pc.z0, 0); assert.equal(pc.z1, 0);
    // road is to the left of the travel direction
    const r0 = s.pits[0].road[0];
    const h = pc.h0 * Math.PI / 180;
    const cross = Math.cos(h) * (r0.y - pc.y0) - Math.sin(h) * (r0.x - pc.x0);
    assert.ok(cross > 0, 'pit road must be on the left');
  }
});

test('lane-change curves keep their fixed turning direction', () => {
  const inv = { SF: 1, S: 16, C1: 6, XLIO: 1, XLOI: 1 };
  const r = S.solve(inv, { maxBridges: 0, timeBudgetMs: 2000 });
  assert.ok(r.solutions.length > 0);
  for (const s of r.solutions) for (const [t, d] of s.seq) if (t === 'XLIO' || t === 'XLOI') assert.equal(d, 1);
});

test('inventory errors are reported', () => {
  assert.throws(() => S.solve({ SF: 1, S: 10, C1: 6, MONO: 1 }), /need a pit lane/);
  assert.throws(() => S.solve({ SF: 1, S: 10, C1: 6, PIT: 2 }), /one pit lane/);
});
