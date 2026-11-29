// Carrera Digital 132/124 layout solver. Pure JS, no dependencies.
// Units: millimetres, degrees. Heading 0 = +x, positive = counter-clockwise (left turn).
(function (root) {
  'use strict';

  // ---- Piece catalogue (approximate Carrera geometry, all editable) -------
  const TRACK_WIDTH = 198;          // mm, Carrera 124/132 track section width
  const RADIUS_STEP = 200;          // Carrera: R1..R4 outer edges at 0.4 / 0.6 / 0.8 / 1.0 m
  const R1_CENTRE = 300;            // centre-line radius of curve 1 (inner edge ~200, outer ~400)

  // Curve centre radii are derived from R1 so the catalogue can be re-tuned.
  const CATALOG = {
    SF: { kind: 'straight', len: 345, label: 'Start/finish straight', art: 'from your set' },
    S:  { kind: 'straight', len: 345, label: 'Standard straight', art: '20509 / 20601' },
    S3: { kind: 'straight', len: 115, label: '1/3 straight', art: '20611' },
    S4: { kind: 'straight', len: 86.25, label: '1/4 straight', art: '20612' },
    C1: { kind: 'curve', ring: 0, ang: 60, label: 'Curve 1/60°', art: '20571' },
    C1h: { kind: 'curve', ring: 0, ang: 30, label: 'Curve 1/30°', art: '20577' },
    C2: { kind: 'curve', ring: 1, ang: 30, label: 'Curve 2/30°', art: '20572' },
    C3: { kind: 'curve', ring: 2, ang: 30, label: 'Curve 3/30°', art: '20573' },
    C4: { kind: 'curve', ring: 3, ang: 15, label: 'Curve 4/15°', art: '20578' },
    // DIGITAL special pieces. `units` = length in standard straights; they are
    // placed inside straight runs. Handed pieces only work in one driving direction.
    LCL: { kind: 'straight', units: 2, special: true, handed: true, label: 'Lane change section, left', art: '20030343' },
    LCR: { kind: 'straight', units: 2, special: true, handed: true, label: 'Lane change section, right', art: '20030345' },
    DLC: { kind: 'straight', units: 2, special: true, label: 'Double lane change section', art: '20030347' },
    NAL: { kind: 'straight', units: 2, special: true, handed: true, label: 'Narrow section, left', art: '20030350' },
    NAR: { kind: 'straight', units: 2, special: true, handed: true, label: 'Narrow section, right', art: '20030351' },
    CHK: { kind: 'straight', units: 1, special: true, label: 'Check lane', art: '20030371' },
    // pit lane set: entry lane change + standard straight + exit lane change on the
    // main track, single-lane pit road alongside on the left in driving direction.
    // Every mono-rail extension (20030341) adds one single-lane straight to the pit
    // road and needs one standard straight from the inventory alongside it.
    PIT: { kind: 'straight', units: 3, special: true, handed: true, label: 'Pit lane', art: '20030356' },
    // lane-change curves: R1, two 30° sections = 60°, turning direction fixed
    XLIO: { kind: 'curve', ring: 0, ang: 60, force: 1, special: true, handed: true, label: 'Lane-change curve left, inside to outside', art: '20030362' },
    XLOI: { kind: 'curve', ring: 0, ang: 60, force: 1, special: true, handed: true, label: 'Lane-change curve left, outside to inside', art: '20030363' },
    XRIO: { kind: 'curve', ring: 0, ang: 60, force: -1, special: true, handed: true, label: 'Lane-change curve right, inside to outside', art: '20030364' },
    XROI: { kind: 'curve', ring: 0, ang: 60, force: -1, special: true, handed: true, label: 'Lane-change curve right, outside to inside', art: '20030365' },
  };
  const PIT_LANE_WIDTH = 110;       // mm, footprint of the single-lane pit road (approx.)
  const isSpecialStraight = (t) => CATALOG[t] && CATALOG[t].special && CATALOG[t].kind === 'straight';
  function setGeometry(g) {
    const r1 = (g && g.r1) || R1_CENTRE, step = (g && g.radiusStep) || RADIUS_STEP;
    const len = (g && g.straight) || 345;
    for (const p of Object.values(CATALOG)) {
      if (p.kind === 'curve') p.r = r1 + p.ring * step;
    }
    CATALOG.SF.len = CATALOG.S.len = len; CATALOG.S3.len = len / 3; CATALOG.S4.len = len / 4;
    const ext = (g && g.pitExtensions) || 0;
    CATALOG.PIT.units = 3 + ext;
    for (const p of Object.values(CATALOG)) if (p.units) p.len = p.units * len;
  }
  setGeometry();

  const DEFAULTS = {
    trackWidth: TRACK_WIDTH,
    clearance: 100,        // mm of height difference required where tracks cross
    maxGrade: 0.10,        // rise per mm of track
    flatMargin: 120,       // mm of full height kept beyond each side of the overlap
    minCrossAngle: 45,     // degrees; shallower overlaps cannot be bridged
    maxBridges: 1,
    minBridges: 0,
    closeTol: 6,           // mm closure tolerance (Carrera joints have a few mm of play)
    useAll: true,          // false: leftovers allowed
    timeBudgetMs: 3000,
    nodeBudgetPerRestart: 40000,
    maxSolutions: 300,
    perFamily: 4,          // variants kept per curve pattern
    sampleStep: 40,        // mm between collision samples on the centre line
    seed: 12345,
  };

  const D2R = Math.PI / 180;
  const norm = (h) => ((h % 360) + 360) % 360;

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gcd(a, b) { while (b) { [a, b] = [b, a % b]; } return Math.abs(a); }

  // Geometry of one placed piece: returns end pose and centre-line samples.
  // dir: 0 straight, +1 left, -1 right
  function placePiece(type, dir, x, y, h, s0, step) {
    const p = CATALOG[type] || type;
    const pts = [];
    if (p.kind === 'straight') {
      const n = Math.max(1, Math.ceil(p.len / step));
      const ux = Math.cos(h * D2R), uy = Math.sin(h * D2R);
      for (let i = 0; i <= n; i++) {
        const t = (p.len * i) / n;
        pts.push({ x: x + ux * t, y: y + uy * t, h, s: s0 + t });
      }
      return { x: x + ux * p.len, y: y + uy * p.len, h, len: p.len, pts };
    }
    const arc = p.r * p.ang * D2R;
    const n = Math.max(2, Math.ceil(arc / step));
    // centre of the turning circle
    const cx = x - dir * p.r * Math.sin(h * D2R);
    const cy = y + dir * p.r * Math.cos(h * D2R);
    for (let i = 0; i <= n; i++) {
      const a = (p.ang * i) / n;
      const hh = h + dir * a;
      pts.push({
        x: cx + dir * p.r * Math.sin(hh * D2R),
        y: cy - dir * p.r * Math.cos(hh * D2R),
        h: hh, s: s0 + (arc * i) / n,
      });
    }
    const he = h + dir * p.ang;
    return {
      x: cx + dir * p.r * Math.sin(he * D2R),
      y: cy - dir * p.r * Math.cos(he * D2R),
      h: norm(he), len: arc, pts,
    };
  }

  // Spatial hash of samples
  class Grid {
    constructor(cell) { this.cell = cell; this.m = new Map(); }
    key(ix, iy) { return ix * 73856093 ^ iy * 19349663; }
    add(pt) {
      const k = this.key(Math.floor(pt.x / this.cell), Math.floor(pt.y / this.cell));
      let b = this.m.get(k); if (!b) { b = []; this.m.set(k, b); } b.push(pt);
    }
    remove(pt) {
      const k = this.key(Math.floor(pt.x / this.cell), Math.floor(pt.y / this.cell));
      const b = this.m.get(k); const i = b.lastIndexOf(pt); b.splice(i, 1);
    }
    near(x, y, out) {
      const ix = Math.floor(x / this.cell), iy = Math.floor(y / this.cell);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const b = this.m.get(this.key(ix + dx, iy + dy)); if (b) for (const p of b) out.push(p);
      }
    }
  }

  function crossAngle(h1, h2) {
    let d = Math.abs(norm(h1) - norm(h2)) % 180;
    return d > 90 ? 180 - d : d;
  }

  // ---- Full validation of a closed sequence: overlaps, bridges, elevation --
  function analyse(seq, opt) {
    const W = opt.trackWidth;
    const step = opt.sampleStep;
    let x = 0, y = 0, h = 0, s = 0;
    const pieces = [];
    const pts = [];
    for (const [type, dir] of seq) {
      const r = placePiece(type, dir, x, y, h, s, step);
      const pi = pieces.length;
      const own = r.pts;
      for (const p of own) p.pi = pi;
      pieces.push({ type, dir, x0: x, y0: y, h0: h, s0: s, x1: r.x, y1: r.y, h1: r.h, s1: s + r.len });
      // drop duplicated joint sample
      for (let i = pi === 0 ? 0 : 1; i < own.length; i++) pts.push(own[i]);
      x = r.x; y = r.y; h = r.h; s += r.len;
    }
    const L = s;
    const closeErr = Math.hypot(x, y);
    const gap = W * 1.6; // samples closer than this along the track are neighbours, not overlaps
    const grid = new Grid(W);
    for (const p of pts) grid.add(p);
    const overlaps = [];
    const buf = [];
    for (const p of pts) {
      buf.length = 0; grid.near(p.x, p.y, buf);
      for (const q of buf) {
        if (q.s <= p.s) continue;
        const ds = q.s - p.s;
        if (Math.min(ds, L - ds) < gap) continue;
        if (Math.hypot(p.x - q.x, p.y - q.y) < W) overlaps.push([p, q]);
      }
    }
    // cluster overlaps into crossings
    const crossings = [];
    for (const [p, q] of overlaps) {
      const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
      let c = crossings.find((c) => Math.hypot(c.x - mx, c.y - my) < 2.5 * W);
      if (!c) { c = { x: mx, y: my, n: 0, a: [Infinity, -Infinity], b: [Infinity, -Infinity], minAng: 90 }; crossings.push(c); }
      c.n++;
      c.x += (mx - c.x) / c.n; c.y += (my - c.y) / c.n;
      c.a[0] = Math.min(c.a[0], p.s); c.a[1] = Math.max(c.a[1], p.s);
      c.b[0] = Math.min(c.b[0], q.s); c.b[1] = Math.max(c.b[1], q.s);
    }
    // crossing angle measured at the centre of the overlap on each pass
    for (const c of crossings) {
      const pa = nearestByS(pts, (c.a[0] + c.a[1]) / 2);
      const pb = nearestByS(pts, (c.b[0] + c.b[1]) / 2);
      c.angle = crossAngle(pa.h, pb.h);
    }
    const res = { pieces, pts, L, closeErr, overlaps, crossings, ok: false, reason: '' };
    if (crossings.some((c) => c.angle < opt.minCrossAngle)) { res.reason = 'shallow overlap'; return res; }
    if (crossings.length > opt.maxBridges) { res.reason = 'too many crossings'; return res; }
    if (crossings.length < opt.minBridges) { res.reason = 'too few bridges'; return res; }

    // try every up/down assignment, keep the one with the least raised track
    const k = crossings.length;
    let best = null;
    for (let mask = 0; mask < (1 << k); mask++) {
      const raised = crossings.map((c, i) => ((mask >> i) & 1 ? c.b : c.a));
      const z = (sv) => elevation(sv, raised, opt, L);
      let good = true;
      for (const [p, q] of overlaps) {
        if (Math.abs(z(p.s) - z(q.s)) < opt.clearance - 1e-6) { good = false; break; }
      }
      if (!good) continue;
      // the start/finish piece must be flat on the ground
      const sf = pieces[0];
      if (z(sf.s0) > 0 || z(sf.s1) > 0 || z((sf.s0 + sf.s1) / 2) > 0) continue;
      let raisedLen = 0;
      for (const p of pts) if (z(p.s) > 0) raisedLen += step;
      if (!best || raisedLen < best.raisedLen) best = { mask, raised, raisedLen };
    }
    if (!best) { res.reason = 'no valid elevation'; return res; }
    res.raised = best.raised;
    res.z = (sv) => elevation(sv, best.raised, opt, L);
    // pit lanes: on the floor, with a clear single-lane road on the left
    res.pits = [];
    for (const pc of pieces) {
      if (pc.type !== 'PIT') continue;
      const own = pts.filter((p) => p.s >= pc.s0 - 1e-6 && p.s <= pc.s1 + 1e-6);
      if (own.some((p) => res.z(p.s) > 0)) { res.ok = false; res.reason = 'pit lane on a ramp'; return res; }
      const off = W / 2 + PIT_LANE_WIDTH / 2 + 4;
      const road = [];
      const len = pc.s1 - pc.s0, inset = CATALOG.S.len * 0.5;
      const ux = Math.cos(pc.h0 * D2R), uy = Math.sin(pc.h0 * D2R);
      for (let d = inset; d <= len - inset + 1e-6; d += step) {
        road.push({ x: pc.x0 + ux * d - uy * off, y: pc.y0 + uy * d + ux * off });
      }
      const buf = [];
      for (const r of road) {
        buf.length = 0; grid.near(r.x, r.y, buf);
        for (const q of buf) {
          if (Math.hypot(r.x - q.x, r.y - q.y) >= W / 2 + PIT_LANE_WIDTH / 2) continue;
          if (res.z(q.s) >= opt.clearance) continue; // bridged over the pit road
          res.reason = 'pit lane blocked'; return res;
        }
      }
      res.pits.push({ piece: pieces.indexOf(pc), road, width: PIT_LANE_WIDTH, offset: off });
    }
    res.ok = true;
    return res;
  }

  function nearestByS(pts, s) {
    let lo = 0, hi = pts.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (pts[m].s < s) lo = m + 1; else hi = m; }
    return pts[lo];
  }

  // Trapezoid height profile: full clearance on each raised interval (plus margin),
  // then descending at maxGrade. Distances are measured around the closed loop.
  function elevation(s, raised, opt, L) {
    let z = 0;
    for (const [a0, a1] of raised) {
      const lo = a0 - opt.flatMargin, hi = a1 + opt.flatMargin;
      let d;
      if (s >= lo && s <= hi) d = 0;
      else {
        const dl = Math.min(Math.abs(s - lo), L - Math.abs(s - lo));
        const dh = Math.min(Math.abs(s - hi), L - Math.abs(s - hi));
        d = Math.min(dl, dh);
        // inside the interval when wrapped around
        if (lo < 0 && s >= lo + L) d = 0;
        if (hi > L && s <= hi - L) d = 0;
      }
      z = Math.max(z, opt.clearance - opt.maxGrade * d);
    }
    return Math.max(0, Math.round(z));
  }

  // ---- Search ----------------------------------------------------------
  // Key observation: headings depend only on the order and direction of the
  // curves, never on the straights. So the search has two levels:
  //   1. choose a cyclic sequence of curves (type + left/right) whose total
  //      turning is a valid loop (+-360 for a plain loop, 0 / +-720 when the
  //      track may cross itself over a bridge);
  //   2. for that sequence, the curves contribute a fixed displacement vector C.
  //      Straights in the gap after curve i all point along heading h_i, so
  //      closing the loop is a small integer problem
  //          sum_dir  n_dir * len * u(h_dir) = -C
  //      solved by depth-first search over (direction, straight type) counts,
  //      then the counts are distributed over the gaps that share a direction.
  // Every candidate is then checked for overlaps, bridgeability and elevation.
  function solve(inventory, userOpt) {
    const opt = Object.assign({}, DEFAULTS, userOpt || {});
    setGeometry(opt.geometry);
    const rnd = mulberry32(opt.seed >>> 0);
    if (!(inventory.SF > 0)) throw new Error('Inventory needs one start/finish straight (SF).');
    const t0 = Date.now();
    const timeUp = () => Date.now() - t0 > opt.timeBudgetMs;
    const stats = { curveSeqs: 0, closures: 0, candidates: 0, rejected: {}, exhaustive: true };

    for (const t of Object.keys(inventory)) {
      if (t !== 'MONO' && !CATALOG[t]) throw new Error(`Unknown piece type ${t}`);
    }
    const pitExt = inventory.MONO || 0;
    if ((inventory.PIT || 0) > 1) throw new Error('Only one pit lane per layout is supported.');
    if (pitExt > 0 && !(inventory.PIT > 0)) throw new Error('Mono-rail pit extensions need a pit lane.');
    if (pitExt > (inventory.S || 0)) throw new Error('Each pit extension needs one standard straight beside it.');
    setGeometry(Object.assign({}, opt.geometry, { pitExtensions: pitExt }));
    // Special straights are all whole multiples of a standard straight, so the
    // closure search treats them as standard straights and swaps them in later.
    const specials = [];
    let specialUnits = 0;
    for (const t of Object.keys(inventory)) {
      if (!isSpecialStraight(t)) continue;
      for (let i = 0; i < inventory[t]; i++) specials.push(t);
      specialUnits += inventory[t] * (t === 'PIT' ? 3 : CATALOG[t].units); // extensions come from S
    }
    specials.sort((a, b) => CATALOG[b].units - CATALOG[a].units);
    const closureInv = Object.assign({}, inventory, { S: (inventory.S || 0) + specialUnits });
    const curveTypes = Object.keys(inventory).filter((t) => CATALOG[t] && CATALOG[t].kind === 'curve' && inventory[t] > 0);
    const straightTypes = Object.keys(closureInv).filter((t) => t !== 'SF' && !isSpecialStraight(t) && CATALOG[t] && CATALOG[t].kind === 'straight' && closureInv[t] > 0)
      .sort((a, b) => closureInv[b] - closureInv[a]);
    inventory = closureInv;
    stats.specials = specials;
    const targets = opt.maxBridges > 0 ? [360, 0, 720] : [360]; // mirror images give the negatives

    // ---- level 1: curve sequences ----
    const curveSeqs = enumerateCurveSequences(inventory, curveTypes, targets, opt, rnd, stats);
    stats.curveSeqs = curveSeqs.length;

    const results = new Map(); // shape key -> best variant
    const famCount = new Map(); // family -> number of variants kept
    const straightAvail = straightTypes.map((t) => inventory[t]);

    // round-robin over curve sequences so a time limit still gives variety
    const gens = curveSeqs.map((cs) => closeWithStraights(cs, straightTypes, straightAvail, opt, rnd, stats, specials));
    let active = gens.slice();
    while (active.length && !timeUp() && results.size < opt.maxSolutions) {
      const next = [];
      for (const g of active) {
        if (timeUp() || results.size >= opt.maxSolutions) { stats.exhaustive = false; break; }
        const it = g.next();
        if (it.done) continue;
        next.push(g);
        const seq = it.value;
        stats.candidates++;
        const shape = shapeKey(seq);
        const fam = familyKey(seq);
        const prev = results.get(shape);
        if (!prev && (famCount.get(fam) || 0) >= opt.perFamily) continue;
        if (prev && prev.sfScore >= sfScore(seq)) continue;
        const a = analyse(seq, opt);
        if (!a.ok) { stats.rejected[a.reason] = (stats.rejected[a.reason] || 0) + 1; continue; }
        if (!prev) famCount.set(fam, (famCount.get(fam) || 0) + 1);
        results.set(shape, { seq, analysis: a, sfScore: sfScore(seq), shape });
      }
      active = next;
    }
    if (active.length) stats.exhaustive = false;
    stats.ms = Date.now() - t0;
    const solutions = [...results.values()].map((s) => summarise(s, opt));
    return { solutions, stats, opt };
  }

  // Level 1. Exhaustive when the space is small, otherwise many short random
  // descents (each with a small node budget) so the sample stays diverse.
  function enumerateCurveSequences(inventory, curveTypes, targets, opt, rnd, stats) {
    const counts = curveTypes.map((t) => inventory[t]);
    const angs = curveTypes.map((t) => CATALOG[t].ang);
    const total = counts.reduce((a, b) => a + b, 0);
    const cap = 3000;
    const out = new Map();
    const seq = [];
    let remAng = counts.reduce((a, c, i) => a + c * angs[i], 0);
    const minLen = opt.useAll ? total : Math.min(total, 4);
    let nodes = 0, nodeLimit = Infinity, random = false;
    function emit() {
      const key = seq.map(([t, d]) => t + d).join(',');
      if (!out.has(key)) out.set(key, seq.slice());
    }
    function rec(turn) {
      if (++nodes > nodeLimit || out.size >= cap) return;
      if (seq.length >= minLen && targets.includes(turn)) {
        emit();
        if (opt.useAll) return;
      }
      if (seq.length === total) return;
      if (!targets.some((t) => Math.abs(t - turn) <= remAng)) return;
      const moves = [];
      for (let i = 0; i < curveTypes.length; i++) {
        if (!counts[i]) continue;
        const f = CATALOG[curveTypes[i]].force;
        if (f) moves.push([i, f]); else { moves.push([i, 1]); moves.push([i, -1]); }
      }
      if (random) for (let i = moves.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [moves[i], moves[j]] = [moves[j], moves[i]]; }
      for (const [i, d] of moves) {
        counts[i]--; remAng -= angs[i];
        seq.push([curveTypes[i], d]);
        rec(turn + d * angs[i]);
        seq.pop();
        counts[i]++; remAng += angs[i];
        if (nodes > nodeLimit || out.size >= cap) return;
      }
    }
    // try exhaustively first
    nodeLimit = 300000;
    rec(0);
    if (nodes > nodeLimit || out.size >= cap) {
      stats.exhaustive = false;
      out.clear();
      random = true;
      const t0 = Date.now();
      while (out.size < cap && Date.now() - t0 < opt.timeBudgetMs * 0.25) {
        nodes = 0; nodeLimit = 400;
        rec(0);
      }
    }
    const list = [...out.values()];
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    return list;
  }

  // Generator: yields full piece sequences (starting with SF) that close.
  function* closeWithStraights(curveSeq, straightTypes, straightAvail, opt, rnd, stats, specials) {
    const n = curveSeq.length;
    // headings of the n+1 gaps; gap 0 holds SF, gap n is also heading 0
    const gapHead = [0];
    let x = CATALOG.SF.len, y = 0, h = 0;
    for (const [t, d] of curveSeq) {
      const r = placePiece(t, d, x, y, h, 0, 1e9);
      x = r.x; y = r.y; h = r.h;
      gapHead.push(r.h);
    }
    // x,y now = SF + all curve chords (straights add on top)
    if (norm(h) > 1e-6 && norm(h) < 360 - 1e-6) return;
    const dirs = [...new Set(gapHead.map((g) => Math.round(norm(g) * 1000) / 1000))];
    const gapsOfDir = dirs.map((dd) => gapHead.map((g, i) => [g, i]).filter(([g]) => Math.abs(norm(g) - dd) < 1e-6).map(([, i]) => i));
    // unknowns: count of straight type k laid in direction j
    const vars = [];
    for (let j = 0; j < dirs.length; j++) for (let k = 0; k < straightTypes.length; k++) {
      const len = CATALOG[straightTypes[k]].len;
      vars.push({ j, k, dx: len * Math.cos(dirs[j] * D2R), dy: len * Math.sin(dirs[j] * D2R), len });
    }
    const avail = straightAvail.slice();
    const remLenOfType = (k) => avail[k] * CATALOG[straightTypes[k]].len;
    const counts = new Array(vars.length).fill(0);
    const tol = opt.closeTol;

    // The last two unknowns (longest straight type, two well-conditioned
    // directions) are solved directly from the 2x2 linear system; the rest are
    // enumerated depth-first in random order under a node budget.
    vars.forEach((v, i) => { v.idx = i; });
    let pair = null, bestCond = 0;
    for (let a = 0; a < dirs.length; a++) for (let b = a + 1; b < dirs.length; b++) {
      const sn = Math.abs(Math.sin((dirs[a] - dirs[b]) * D2R));
      if (sn > bestCond + 1e-9) { bestCond = sn; pair = [a, b]; }
    }
    const nT = straightTypes.length;
    let tailVars = [];
    if (pair && bestCond > 0.3) {
      tailVars = [vars[pair[0] * nT], vars[pair[1] * nT]];
    }
    const headVars = vars.filter((v) => !tailVars.includes(v));
    const solutionsCounts = [];
    const maxCountSolutions = 40;
    let vnodes = 0;
    const vnodeLimit = 25000;
    function accept() {
      if (opt.useAll && avail.some((a) => a > 0)) return;
      solutionsCounts.push(counts.slice());
    }
    function dfsVars(vi, rx, ry) {
      if (solutionsCounts.length >= maxCountSolutions || ++vnodes > vnodeLimit) return;
      let remLen = 0;
      for (let k = 0; k < avail.length; k++) remLen += remLenOfType(k);
      if (Math.hypot(rx, ry) > remLen + tol) return;
      if (vi === headVars.length) {
        if (!tailVars.length) { if (Math.hypot(rx, ry) <= tol) accept(); return; }
        const [p, q] = tailVars;
        // solve np*p + nq*q = -(rx, ry)
        const det = p.dx * q.dy - p.dy * q.dx;
        const np = (-rx * q.dy + ry * q.dx) / det;
        const nq = (-ry * p.dx + rx * p.dy) / det;
        const ip = Math.round(np), iq = Math.round(nq);
        if (ip < 0 || iq < 0 || ip + iq > avail[p.k]) return;
        const ex = rx + ip * p.dx + iq * q.dx, ey = ry + ip * p.dy + iq * q.dy;
        if (Math.hypot(ex, ey) > tol) return;
        counts[p.idx] = ip; counts[q.idx] = iq; avail[p.k] -= ip + iq;
        accept();
        avail[p.k] += ip + iq; counts[p.idx] = 0; counts[q.idx] = 0;
        return;
      }
      const v = headVars[vi];
      const maxC = avail[v.k];
      const cand = [];
      for (let c = 0; c <= maxC; c++) cand.push(c);
      for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
      for (const c of cand) {
        counts[v.idx] = c; avail[v.k] -= c;
        dfsVars(vi + 1, rx + c * v.dx, ry + c * v.dy);
        avail[v.k] += c; counts[v.idx] = 0;
        if (solutionsCounts.length >= maxCountSolutions || vnodes > vnodeLimit) return;
      }
    }
    dfsVars(0, x, y);
    if (!solutionsCounts.length) return;
    stats.closures += solutionsCounts.length;

    // distribute each direction's straights over that direction's gaps
    for (const cnt of solutionsCounts) {
      const perVariant = 12;
      for (let v = 0; v < perVariant; v++) {
        const gaps = gapHead.map(() => []);
        for (let j = 0; j < dirs.length; j++) {
          const gl = gapsOfDir[j];
          for (let k = 0; k < straightTypes.length; k++) {
            const c = cnt[j * straightTypes.length + k];
            // v = 0: spread evenly; otherwise random composition
            for (let i = 0; i < c; i++) {
              const g = v === 0 ? gl[i % gl.length] : gl[Math.floor(rnd() * gl.length)];
              gaps[g].push(straightTypes[k]);
            }
          }
        }
        if (specials.length && !placeSpecials(gaps, specials, rnd)) continue;
        // start/finish sits in the run formed by gap n + gap 0
        const seq = [['SF', 0]];
        for (const t of gaps[0]) seq.push([t, 0]);
        for (let i = 0; i < n; i++) {
          seq.push(curveSeq[i]);
          for (const t of gaps[i + 1]) seq.push([t, 0]);
        }
        // centre SF in its straight run: rotate pieces from the tail to the head
        const tail = gaps[n].length, head = gaps[0].length;
        let shift = Math.floor((tail - head) / 2);
        let out = seq;
        if (shift > 0) {
          // moving straights from just before SF to just after it slides SF
          // along its run; the layout is unchanged apart from a translation
          const body = seq.slice(1);
          const moved = body.splice(body.length - shift, shift);
          out = [['SF', 0], ...moved, ...body];
        }
        yield out;
      }
    }
  }

  // Replace runs of standard straights with the special pieces (each needs
  // `units` consecutive standard straights in one gap). Returns false if a
  // special does not fit anywhere.
  function placeSpecials(gaps, specials, rnd) {
    for (const t of specials) {
      const need = CATALOG[t].units;
      const fits = [];
      gaps.forEach((g, gi) => {
        // count S tokens in this gap; specials already placed occupy no S
        if (g.filter((x) => x === 'S').length >= need) fits.push(gi);
      });
      if (!fits.length) return false;
      const g = gaps[fits[Math.floor(rnd() * fits.length)]];
      for (let k = 0; k < need; k++) g.splice(g.indexOf('S'), 1);
      g.splice(Math.floor(rnd() * (g.length + 1)), 0, t);
    }
    return true;
  }

  // Score for where the start/finish sits: prefer it inside a long straight
  function sfScore(seq) {
    let before = 0, after = 0;
    for (let i = seq.length - 1; i > 0 && CATALOG[seq[i][0]].kind === 'straight'; i--) before++;
    for (let i = 1; i < seq.length && CATALOG[seq[i][0]].kind === 'straight'; i++) after++;
    return Math.min(before, after) * 2 + before + after;
  }

  // Family: the curve pattern with straight runs collapsed to a single 'S',
  // so near-identical layouts that only move one straight are grouped.
  function familyKey(seq) {
    const toks = [];
    for (const [t, d] of seq) {
      const k = CATALOG[t].kind === 'straight' && !CATALOG[t].special ? 'S' : t + (d > 0 ? 'L' : d < 0 ? 'R' : '');
      if (k === 'S' && toks[toks.length - 1] === 'S') continue;
      toks.push(k);
    }
    if (toks.length > 1 && toks[0] === 'S' && toks[toks.length - 1] === 'S') toks.pop();
    return shapeKey(toks.map((k) => (k === 'S' || CATALOG[k] ? [k, 0] : [k.slice(0, -1), k.endsWith('L') ? 1 : -1])));
  }
  function countRuns(seq) {
    let runs = 0;
    for (let i = 0; i < seq.length; i++) {
      const a = CATALOG[seq[i][0]].kind, b = CATALOG[seq[(i + seq.length - 1) % seq.length][0]].kind;
      if (a === 'straight' && b !== 'straight') runs++;
    }
    return runs;
  }

  // Shape key: the cyclic layout with SF treated as an ordinary straight,
  // invariant to rotation of the start point, driving direction and mirroring.
  function shapeKey(seq) {
    const toks = seq.map(([t, d]) => (t === 'SF' ? 'S' : t) + (d > 0 ? 'L' : d < 0 ? 'R' : ''));
    const variants = [];
    const mir = (a) => a.map((s) => s.replace(/L$/, '#').replace(/R$/, 'L').replace(/#$/, 'R'));
    // handed pieces (lane changers, pit lane) only work one way round
    const handed = seq.some(([t]) => CATALOG[t] && CATALOG[t].handed);
    const bases = handed ? [toks] : [toks, mir(toks), toks.slice().reverse(), mir(toks.slice().reverse())];
    for (const base of bases) {
      for (let i = 0; i < base.length; i++) variants.push(base.slice(i).concat(base.slice(0, i)).join(' '));
    }
    return variants.sort()[0];
  }


  // canonical form: same physical layout driven backwards, or mirrored
  function canonical(seq) {
    const body = seq.slice(1);
    const enc = (arr) => arr.map(([t, d]) => t + (d > 0 ? 'L' : d < 0 ? 'R' : '')).join(' ');
    const mir = (arr) => arr.map(([t, d]) => [t, -d]);
    const rev = body.slice().reverse();
    return [enc(body), enc(mir(body)), enc(rev), enc(mir(rev))].sort()[0];
  }

  function summarise(sol, opt) {
    const a = sol.analysis;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const W = opt.trackWidth / 2;
    for (const p of a.pts) {
      minX = Math.min(minX, p.x - W); maxX = Math.max(maxX, p.x + W);
      minY = Math.min(minY, p.y - W); maxY = Math.max(maxY, p.y + W);
    }
    const pw = PIT_LANE_WIDTH / 2;
    for (const pit of a.pits) for (const p of pit.road) {
      minX = Math.min(minX, p.x - pw); maxX = Math.max(maxX, p.x + pw);
      minY = Math.min(minY, p.y - pw); maxY = Math.max(maxY, p.y + pw);
    }
    // longest straight run (good for top speed / start)
    let best = 0, cur = 0;
    const seq = sol.seq;
    for (let i = 0; i < 2 * seq.length; i++) {
      const [t] = seq[i % seq.length];
      if (CATALOG[t].kind === 'straight') { cur += CATALOG[t].len; best = Math.max(best, cur); } else cur = 0;
    }
    best = Math.min(best, a.L);
    const used = {};
    for (const [t] of seq) used[t] = (used[t] || 0) + 1;
    return {
      seq, used,
      pieces: a.pieces.map((p) => Object.assign({}, p, { z0: a.z(p.s0), z1: a.z(p.s1) })),
      pts: a.pts.map((p) => ({ x: p.x, y: p.y, h: p.h, s: p.s, pi: p.pi, z: a.z(p.s) })),
      bridges: a.crossings.length,
      crossings: a.crossings.map((c) => ({ x: c.x, y: c.y, angle: c.angle })),
      pits: a.pits,
      handed: seq.some(([t]) => CATALOG[t].handed),
      length: a.L,
      bbox: { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY },
      area: (maxX - minX) * (maxY - minY),
      longestStraight: best,
      closeErr: a.closeErr,
      shapeKey: sol.shape,
      family: familyKey(seq),
      runs: countRuns(seq),
      pieceCount: seq.length,
      key: canonical(seq),
      shape: seq.filter(([t]) => CATALOG[t].kind === 'curve').map(([, d]) => (d > 0 ? 'L' : 'R')).join(''),
    };
  }

  const api = { CATALOG, DEFAULTS, PIT_LANE_WIDTH, solve, analyse, placePiece, canonical, shapeKey, familyKey, setGeometry };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CarreraSolver = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
