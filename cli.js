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
  console.log(`Usage: node cli.js [--<piece> n ...] [--bridges 0|1|2|any] [--leftovers] [--top n] [--time seconds] [--json]
  --S        standard straights, including the start/finish piece (default 22)
  --S3 --S4  1/3 and 1/4 straights
  --C1       curves 1/60° (default 8); C1h = 1/30°, C2 = 2/30°, C3 = 3/30°, C4 = 4/15°
  --LCL --LCR       lane change section left / right (20030343 / 20030345)
  --DLC             double lane change (20030347)
  --XLIO --XLOI     lane-change curve left, inside->outside / outside->inside (20030362/63)
  --XRIO --XROI     lane-change curve right, inside->outside / outside->inside (20030364/65)
  --PIT             pit lane set (20030356), at most 1
  --MONO            mono-rail pit extensions (20030341); each uses one standard straight
  --NAL --NAR       narrow section left / right (20030350 / 20030351)
  --CHK             check lane (20030371)
  --bridges  number of track crossings to build as bridges (default 1)`);
  process.exit(0);
}

const inv = { SF: 1 };
const KEYS = ['S', 'S3', 'S4', 'C1', 'C1h', 'C2', 'C3', 'C4', 'LCL', 'LCR', 'DLC', 'XLIO', 'XLOI', 'XRIO', 'XROI', 'PIT', 'MONO', 'NAL', 'NAR', 'CHK'];
for (const k of KEYS) {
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
    const ext = p.type === 'PIT' && inv.MONO ? ` + ${inv.MONO} mono-rail extension(s)` : '';
    const turn = p.dir === 0 ? '' : p.dir > 0 ? ' left' : ' right';
    const z = p.z0 > 0 ? `  support ${p.z0} mm` : '';
    console.log(`  ${String(i + 1).padStart(2)}. ${c.label}${ext}${turn}${z}`);
  });
});
