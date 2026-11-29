# Carrera Track Designer

Generate closed **Carrera Digital 124 / 132 (and Evolution)** slot-car layouts from the pieces you own, including bridges where the track crosses itself, and get a numbered build order with support heights.

- **Web app:** open `docs/index.html` in a browser (no build step, no dependencies). It can also be served with GitHub Pages from the `docs/` folder.
- **CLI:** `node cli.js --S 22 --C1 8 --bridges 1` (add `--PIT 1 --MONO 1 --LCL 1 ...`, see `node cli.js -h`)
- **Library:** `const { solve } = require('./docs/solver.js')`

## Example

```
$ node cli.js --S 22 --C1 8 --bridges 1 --top 1
69 layouts found in 1.4 s (all patterns checked).

#1  459 x 140 cm, lap 10.10 m, 1 bridge(s), closing gap 4.2 mm
   1. Start/finish straight
   2. Standard straight
   ...
  21. Curve 1/60° left  support 19 mm
  22. Curve 1/60° left  support 50 mm
  23. Standard straight  support 81 mm
  24. Standard straight  support 100 mm
  ...
```

## Piece geometry (assumptions)

Carrera does not publish a full geometry sheet. These values come from retailer/product data and are all configurable (`opt.geometry` in the library, *Geometry and search* in the web app):

| Piece | Art. no. | Geometry used |
|---|---|---|
| Standard straight / start-finish | 20509 | 345 mm |
| 1/3, 1/4 straight | 20610, 20612 | 115 mm, 86.25 mm |
| Curve 1/60° | 20571 | 60°, centre radius 300 mm (inner edge ~200, outer ~400 mm), 6 per circle |
| Curve 1/30° | 20577 | 30°, same radius as curve 1 |
| Curve 2/30°, 3/30° | 20572, 20573 | 30°, radius +200 mm per step (Carrera: outer edges of R1–R4 at 0.4 / 0.6 / 0.8 / 1.0 m) |
| Curve 4/15° | 20578 | 15° |
| Track width | | 198 mm (two lanes ~100 mm apart) |

### DIGITAL special pieces

| Piece | Art. no. | Model |
|---|---|---|
| Lane change section left / right | 20030343 / 20030345 | 2 standard straights long (690 mm, per Carrera catalogue) |
| Double lane change section | 20030347 | 690 mm |
| Lane-change curve L/R, in→out / out→in | 20030362–65 | curve 1, 60° (two 30° sections, assumed), turning direction fixed |
| Pit lane set | 20030356 | 3 pieces on the main track: split lane (pit entry) + standard straight + joined lane (pit exit), 1035 mm; single-lane pit road on the **left** of the travel direction, must be on the floor with free space beside it |
| Mono-rail pit extension | 20030341 | +1 single-lane straight of pit road; uses one of your standard straights alongside |
| Narrow section left / right | 20030350 / 20030351 | 690 mm |
| Check lane | 20030371 | 1 standard straight (length assumed) |

All special straights are whole multiples of a standard straight, so the closure search treats them as standard straights and swaps them into straight runs afterwards. Lane changers and the pit lane work in one driving direction only, so layouts that contain them are never mirrored or reversed. The piece drawings in the web app are schematic top views, not product photos.

**Bridges** are not a special piece: they are ordinary track raised on supports. A bridge is modelled as a required clearance (default 100 mm) over the lower track plus a maximum ramp grade (default 10 %), so a ramp is about 1 m (≈3 straights) each side. The start/finish piece is always kept on the floor.

**Closing gap.** Real Carrera joints have a few mm of play. Layouts whose geometry closes within `closeTol` (default 6 mm) are accepted, and the gap is reported for every layout.

## How it works

Headings depend only on the order and direction of the curves, never on the straights. The search exploits that in two levels:

1. **Curve sequences.** Enumerate cyclic sequences of curves (type + left/right) whose total turning is a valid loop: ±360° for a simple loop, 0° (figure-8) or ±720° when crossings are allowed. Small spaces are enumerated exhaustively; large ones (mixed radii) are sampled with many short random descents.
2. **Straights.** For a fixed curve sequence, the curves contribute a fixed displacement **C**, and every straight in the gap after curve *i* points along heading *hᵢ*. Closing the loop is then a small integer problem, Σ nⱼ·len·u(hⱼ) = −**C**, solved by depth-first search with a reachability bound, with the last two unknowns solved directly from the 2×2 linear system. The counts per direction are then distributed over the gaps that share that direction.
3. **Validation.** Each candidate is laid out, sampled along its centre line and checked with a spatial hash: overlaps between non-neighbouring track are clustered into crossings; shallow (near-parallel) overlaps are rejected; for each up/down assignment of the crossings an elevation profile (flat over the crossing, ramps at the maximum grade) is computed and the layout is kept only if every overlap has full clearance and the start/finish is on the floor.
4. **Ranking and de-duplication.** Layouts that are the same up to start position, driving direction or mirror image are merged; at most a few variants per curve pattern are kept. Default ranking prefers small footprints, few separate straight runs and a small closing gap.

### A note on 60° curves and bridges

With only 1/60° curves and full straights, positions lie on two incommensurable hexagonal lattices (one from straights, one from curve chords), so a loop only closes exactly if both sum to zero separately. A consequence: **with exactly 8 curve-1 pieces, a layout that crosses itself cannot close exactly**; the figure-8-style layouts the tool finds close within 4.2 mm, relying on joint play (345·√3 ≈ 597.6 mm vs. 2 × 300 mm). With a 0.5 mm tolerance the search finds no crossing layout with 8 or 10 curve-1 pieces (plus 22 straights), but hundreds with 12.

## Development

```
npm test          # node:test suite, no dependencies (Node ≥ 18)
node cli.js -h
```

Ideas for later: Carrera's flat crossing (20587), chicane (20030373), banked curves, discrete support heights, export to PNG/PDF.
