#!/usr/bin/env node
'use strict';
// Command-line front end: prints the best layouts and the build order.
// Example: node cli.js --S 22 --C1 8 --bridges 1
const S = require('./docs/solver.js');

const args = process.argv.slice(2);
const get = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};
if (args.includes('--help') || args.includes('-h')) {
  console.log(`Usage: node cli.js [--S n] [--S3 n] [--S4 n] [--C1 n] [--C1h n] [--C2 n] [--C3 n] [--C4 n]
                   [--bridges 0|1|2|any] [--leftovers] [--top n] [--time seconds] [--json]
  --S        standard straights, including the start/finish piece (default 22)
  --C1       curves 1/60° (default 8); C1h = 1/30°, C2 = 2/30°, C3 = 3/30°, C4 = 4/15°
  --bridges  number of track crossings to build as bridges (default 1)`);
  process.exit(0);
}

const inv = { SF: 1 };
for (const k of ['S', 'S3', 'S4', 'C1', 'C1h', 'C2', 'C3', 'C4']) {
  const def = k === 'S' ? 22 : k === 'C1' ? 8 : 0;
  const v = Number(get(k, def));
  if (!Number.isInteger(v) || v < 0) { console.error(`--${k} must be a non-negative integer`); process.exit(2); }
  inv[k] = v;
}
if (inv.S < 1) { console.error('Need at least one straight for the start/finish piece.'); process.exit(2); }
inv.S -= 1;
const br = get('bridges', '1');
const [minB, maxB] = br === 'any' ? [0, 2] : [Number(br), Number(br)];
const opt = {
  minBridges: minB, maxBridges: maxB, useAll: !args.includes('--leftovers'),
  timeBudgetMs: Number(get('time', 4)) * 1000,
};
const r = S.solve(inv, opt);
const sols = r.solutions.sort((a, b) => (b.pieceCount - a.pieceCount) ||
  (a.area / 1e6 + 0.15 * a.runs + 0.04 * a.closeErr) - (b.area / 1e6 + 0.15 * b.runs + 0.04 * b.closeErr));
const top = sols.slice(0, Number(get('top', 3)));

if (args.includes('--json')) {
  console.log(JSON.stringify({ stats: r.stats, layouts: top.map(({ pts, ...rest }) => rest) }, null, 1));
  process.exit(0);
}
console.log(`${sols.length} layouts found in ${(r.stats.ms / 1000).toFixed(1)} s${r.stats.exhaustive ? ' (all patterns checked)' : ''}.`);
top.forEach((s, n) => {
  console.log(`\n#${n + 1}  ${(s.bbox.w / 10).toFixed(0)} x ${(s.bbox.h / 10).toFixed(0)} cm, lap ${(s.length / 1000).toFixed(2)} m, ` +
    `${s.bridges} bridge(s), closing gap ${s.closeErr.toFixed(1)} mm`);
  s.pieces.forEach((p, i) => {
    const c = S.CATALOG[p.type];
    const turn = p.dir === 0 ? '' : p.dir > 0 ? ' left' : ' right';
    const z = p.z0 > 0 ? `  support ${p.z0} mm` : '';
    console.log(`  ${String(i + 1).padStart(2)}. ${c.label}${turn}${z}`);
  });
});
